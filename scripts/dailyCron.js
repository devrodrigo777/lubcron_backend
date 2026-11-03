/**
 * Lubcron Daily Cron Script - Standalone Execution Task
 * 
 * Scheduled to run daily at midnight via cPanel Cron:
 * `node /path/to/backend/scripts/dailyCron.js`
 */

const { prisma } = require('../config/db');
const { saveCronLog } = require('../utils/cronLogger');

// Helper to get today's date in America/Bahia timezone formatted as YYYY-MM-DD
function getBahiaDateToday() {
  const formatter = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Bahia',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });
  const parts = formatter.formatToParts(new Date());
  const year = parts.find(p => p.type === 'year').value;
  const month = parts.find(p => p.type === 'month').value;
  const day = parts.find(p => p.type === 'day').value;
  return `${year}-${month}-${day}`;
}

async function runDailyCron() {
  const logLines = [];
  const originalLog = console.log;
  const originalError = console.error;

  // Intercept logs to store in timeline
  console.log = (...args) => {
    const msg = args.map(arg => typeof arg === 'object' ? JSON.stringify(arg) : String(arg)).join(' ');
    logLines.push(msg);
    originalLog(...args);
  };

  console.error = (...args) => {
    const msg = '[ERROR] ' + args.map(arg => typeof arg === 'object' ? JSON.stringify(arg) : String(arg)).join(' ');
    logLines.push(msg);
    originalError(...args);
  };

  console.log('[CRON] Iniciando rotina diária de consolidação às:', new Date().toLocaleString('pt-BR'));

  const todayStr = getBahiaDateToday();
  console.log(`[CRON] Data de referência (America/Bahia): ${todayStr}`);

  // Prevenção atômica de concorrência com PostgreSQL Advisory Lock
  const CRON_ADVISORY_LOCK_ID = 987654321;
  let hasLock = false;
  try {
    const lockResult = await prisma.$queryRawUnsafe(`SELECT pg_try_advisory_lock(${CRON_ADVISORY_LOCK_ID}) as acquired;`);
    hasLock = lockResult && lockResult[0] && (lockResult[0].acquired === true || lockResult[0].acquired === 1);
    if (!hasLock) {
      console.warn('[CRON] Outro processo do dailyCron já está em execução no momento. Execução concorrente ignorada com sucesso para evitar duplicidades.');
      return;
    }
  } catch (lockErr) {
    console.warn('[CRON] Aviso de advisory lock no banco (seguindo em modo padrão):', lockErr.message);
  }

  try {
    // 1. Atualizar tarefas antigas pendentes para ATRASADA (ignorando feriados e dias não-úteis)
    console.log('[CRON] Buscando tarefas pendentes anteriores para análise de atraso...');
    const pendingTasks = await prisma.scheduledTask.findMany({
      where: {
        date: {
          lt: todayStr
        },
        status: 'PENDENTE'
      },
      include: {
        tenant: {
          include: {
            holidays: true
          }
        }
      }
    });

    console.log(`[CRON] Encontradas ${pendingTasks.length} tarefas pendentes anteriores. Verificando dias de funcionamento e feriados...`);

    let updatedToOverdue = 0;
    let skippedOverdue = 0;

    for (const task of pendingTasks) {
      const { tenant, date } = task;

      // Determine if date is non-operating or holiday
      const targetDay = new Date(date + 'T12:00:00');
      const dayOfWeek = targetDay.getDay(); // 0 = Domingo, 1 = Segunda, ..., 6 = Sábado

      let operatingDays = [1, 2, 3, 4, 5]; // Default: Segunda a Sexta
      try {
        if (tenant && tenant.operatingDays) {
          operatingDays = typeof tenant.operatingDays === 'string'
            ? JSON.parse(tenant.operatingDays)
            : tenant.operatingDays;
        }
      } catch (e) {
        // Fallback
      }

      const isNonOperating = !operatingDays.includes(dayOfWeek);
      const isHoliday = tenant && tenant.holidays ? tenant.holidays.some(h => h.date === date) : false;

      if (isHoliday || isNonOperating) {
        console.log(`[CRON] Mantendo status PENDENTE para tarefa ${task.id} (Ponto: ${task.pointId}) em ${date} por cair em dia não-útil/feriado.`);
        skippedOverdue++;
        continue;
      }

      // Check if point was executed strictly on this exact date
      let isAlreadyExecuted = false;
      if (task.point?.lastPerformedAt) {
        try {
          const lastPerfStr = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'America/Bahia',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
          }).format(new Date(task.point.lastPerformedAt));
          if (lastPerfStr === date) {
            isAlreadyExecuted = true;
          }
        } catch (e) {}
      }

      if (!isAlreadyExecuted) {
        const matchingExec = await prisma.execution.findFirst({
          where: {
            pointId: task.pointId,
            tenantId: task.tenantId,
            performedAt: {
              gte: new Date(date + 'T00:00:00-03:00'),
              lte: new Date(date + 'T23:59:59-03:00')
            },
            status: { in: ['EXECUTED', 'EXECUTADA', 'CONFIRMADA', 'CONCLUIDA'] }
          }
        });
        if (matchingExec) {
          isAlreadyExecuted = true;
        }
      }

      if (isAlreadyExecuted) {
        await prisma.scheduledTask.update({
          where: { id: task.id },
          data: { status: 'EXECUTADA' }
        });
        continue;
      }

      // Update to ATRASADA
      await prisma.scheduledTask.update({
        where: { id: task.id },
        data: { status: 'ATRASADA' }
      });
      updatedToOverdue++;
    }
    console.log(`[CRON] Concluído: ${updatedToOverdue} tarefas atualizadas para "ATRASADA", ${skippedOverdue} mantidas como "PENDENTE" (não-úteis/feriados).`);

    // 2. Buscar pontos de lubrificação ativos (não deletados, não inativados)
    const activePoints = await prisma.lubricationPoint.findMany({
      where: {
        isDeleted: false,
        isActive: true,
        equipment: {
          isDeleted: false,
          isActive: true,
          area: {
            isDeleted: false,
            isActive: true
          }
        }
      },
      include: {
        tenant: true
      }
    });

    console.log(`[CRON] Analisando ${activePoints.length} pontos de lubrificação ativos (incluindo status PARADO)...`);

    let createdCount = 0;
    let skippedCount = 0;

    for (const point of activePoints) {
      // 2.0.1 Verificar Jornada de Operações (dias de funcionamento da empresa) e Feriados
      const targetDay = new Date(todayStr + 'T12:00:00');
      const dayOfWeek = targetDay.getDay(); // 0 = Domingo, 1 = Segunda, ..., 6 = Sábado
      
      let operatingDays = [1, 2, 3, 4, 5]; // Default: Segunda a Sexta
      try {
        if (point.tenant && point.tenant.operatingDays) {
          operatingDays = JSON.parse(point.tenant.operatingDays);
        }
      } catch (e) {
        // Fallback
      }

      if (!operatingDays.includes(dayOfWeek)) {
        console.log(`[CRON] Hoje (${todayStr}, dia da semana: ${dayOfWeek}) não é um dia de funcionamento para a empresa "${point.tenant ? point.tenant.name : 'Desconhecida'}". Ignorando ponto ${point.name}.`);
        continue;
      }

      // 2.0.2 Verificar se hoje é Feriado para esta empresa
      const isHoliday = await prisma.holiday.findFirst({
        where: {
          tenantId: point.tenantId,
          date: todayStr
        }
      });

      if (isHoliday) {
        console.log(`[CRON] Hoje (${todayStr}) é feriado ("${isHoliday.description}") para a empresa "${point.tenant ? point.tenant.name : 'Desconhecida'}". Atividade suspensa, ignorando ponto ${point.name}.`);
        continue;
      }

      // 2.1 Verificar se o ponto bate na agenda matemática de hoje
      const startBaseStr = point.startDate || '2024-01-01';
      // Normalize timezone parsing
      const startBase = startBaseStr.includes('T') ? new Date(startBaseStr) : new Date(startBaseStr + 'T12:00:00');
      startBase.setHours(12, 0, 0, 0);

      targetDay.setHours(12, 0, 0, 0);

      const diffMs = targetDay.getTime() - startBase.getTime();
      const diffDays = Math.round(diffMs / 86400000);

      const freq = point.frequencyDays || 30;
      const isScheduledToday = diffDays >= 0 && (diffDays % freq === 0);

      // 2.1.2 Verificar se foi reprogramado para hoje
      const rescheduledToToday = await prisma.taskAction.findFirst({
        where: {
          pointId: point.id,
          action: 'REPROGRAM',
          reprogrammedToDate: todayStr
        }
      });

      const isRescheduledForToday = !!rescheduledToToday;

      if (isScheduledToday) {
        // 2.2 Verificar se já existe registro físico da tarefa de hoje para evitar duplicidade
        const existingTask = await prisma.scheduledTask.findFirst({
          where: {
            pointId: point.id,
            date: todayStr
          }
        });

        if (existingTask) {
          console.log(`[CRON] Tarefa física já existe para o ponto ${point.name} (${point.id}) em ${todayStr}. Ignorando.`);
          skippedCount++;
          continue;
        }

        // 2.3 Verificar se a tarefa já foi executada ou adiantada hoje (execuções com sucesso realizadas na data de hoje)
        const executionsToday = await prisma.execution.findFirst({
          where: {
            pointId: point.id,
            status: 'EXECUTED',
            performedAt: {
              gte: new Date(todayStr + 'T00:00:00Z'),
              lte: new Date(todayStr + 'T23:59:59Z')
            }
          }
        });

        if (executionsToday) {
          console.log(`[CRON] Ponto ${point.name} já possui execução registrada hoje (${todayStr}). Criando tarefa com status EXECUTADA.`);
          await prisma.scheduledTask.create({
            data: {
              pointId: point.id,
              date: todayStr,
              status: 'EXECUTADA',
              tenantId: point.tenantId
            }
          });
          createdCount++;
          continue;
        }

        // 2.4 Verificar se existe alguma exceção de cronograma (TaskAction) registrada previamente para hoje
        const taskAction = await prisma.taskAction.findFirst({
          where: {
            pointId: point.id,
            date: todayStr
          }
        });

        let finalStatus = 'PENDENTE';
        let reprogrammedToVal = null;

        if (taskAction) {
          if (taskAction.action === 'CANCEL') {
            finalStatus = 'CANCELADA';
            console.log(`[CRON] Ponto ${point.name} cancelado previamente para hoje (${todayStr}) via exceção.`);
          } else if (taskAction.action === 'REPROGRAM') {
            finalStatus = 'REPROGRAMADA';
            reprogrammedToVal = taskAction.reprogrammedToDate;
            console.log(`[CRON] Ponto ${point.name} reprogramado previamente para ${reprogrammedToVal} via exceção.`);
          }
        }

        // 2.5 Criar registro físico da tarefa planejada para hoje
        await prisma.scheduledTask.create({
          data: {
            pointId: point.id,
            date: todayStr,
            status: finalStatus,
            reprogrammedTo: reprogrammedToVal,
            tenantId: point.tenantId
          }
        });

        createdCount++;
      }
    }

    console.log(`[CRON] Processamento diário finalizado.`);
    console.log(`[CRON] Tarefas físicas criadas/processadas para hoje: ${createdCount}`);
    console.log(`[CRON] Pontos pulados por já possuírem tarefa hoje: ${skippedCount}`);

    // Cleanup: 1. Old read notifications (older than 10 days)
    try {
      const tenDaysAgo = new Date();
      tenDaysAgo.setDate(tenDaysAgo.getDate() - 10);
      console.log(`[CRON] Buscando notificações lidas criadas antes de ${tenDaysAgo.toISOString()}...`);
      const deletedNotifications = await prisma.notification.deleteMany({
        where: {
          read: true,
          createdAt: {
            lt: tenDaysAgo
          }
        }
      });
      console.log(`[CRON] ${deletedNotifications.count} notificações antigas lidas foram deletadas.`);
    } catch (cleanupErr) {
      console.error('[CRON] Erro ao limpar notificações antigas:', cleanupErr);
    }

    // Cleanup: 1.1. Soft-deleted notifications (older than 30 days)
    try {
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
      console.log(`[CRON] Buscando notificações limpas (soft-deleted) há mais de 30 dias...`);
      const deletedSoftNotifs = await prisma.notification.deleteMany({
        where: {
          deletedAt: {
            lt: thirtyDaysAgo
          }
        }
      });
      console.log(`[CRON] ${deletedSoftNotifs.count} notificações limpas (soft-deleted) foram permanentemente deletadas.`);
    } catch (cleanupErr) {
      console.error('[CRON] Erro ao limpar notificações limpas antigas:', cleanupErr);
    }

    // Cleanup: 2. Old access logs (older than 30 days)
    try {
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
      console.log(`[CRON] Buscando logs de acesso criados antes de ${thirtyDaysAgo.toISOString()}...`);
      const deletedLogs = await prisma.accessLog.deleteMany({
        where: {
          accessedAt: {
            lt: thirtyDaysAgo
          }
        }
      });
      console.log(`[CRON] ${deletedLogs.count} logs de acesso antigos foram deletados.`);
    } catch (cleanupErr) {
      console.error('[CRON] Erro ao limpar logs de acesso antigos:', cleanupErr);
    }

    // Cleanup: 3. Devices (SSE and PUSH subscriptions) older than 3 days
    try {
      const threeDaysAgo = new Date();
      threeDaysAgo.setDate(threeDaysAgo.getDate() - 3);
      console.log(`[CRON] Buscando dispositivos SSE e PUSH inativos desde ${threeDaysAgo.toISOString()}...`);
      const deletedDevices = await prisma.pushSubscription.deleteMany({
        where: {
          lastActive: {
            lt: threeDaysAgo
          }
        }
      });
      console.log(`[CRON] ${deletedDevices.count} dispositivos inativos foram removidos.`);
    } catch (cleanupErr) {
      console.error('[CRON] Erro ao limpar dispositivos inativos:', cleanupErr);
    }

    // Restore original console log functions
    console.log = originalLog;
    console.error = originalError;

    // Save to global logs timeline
    saveCronLog('SUCCESS', `Consolidação finalizada: ${createdCount} criadas, ${skippedCount} puladas.`, logLines);

    // Disparar notificação de atualização de rotas apenas para empresas cujo dia de hoje é um dia útil / dia de funcionamento
    try {
      const tenants = await prisma.tenant.findMany({
        include: {
          holidays: true
        }
      });
      const notificationService = require('../services/notificationService');
      const targetDay = new Date(todayStr + 'T12:00:00');
      const dayOfWeek = targetDay.getDay(); // 0 = Domingo, 1 = Segunda, ..., 6 = Sábado

      for (const tenant of tenants) {
        let operatingDays = [1, 2, 3, 4, 5];
        try {
          if (tenant.operatingDays) {
            operatingDays = typeof tenant.operatingDays === 'string'
              ? JSON.parse(tenant.operatingDays)
              : tenant.operatingDays;
          }
        } catch (e) {}

        const isNonOperating = !operatingDays.includes(dayOfWeek);
        const isHoliday = tenant.holidays && tenant.holidays.some(h => h.date === todayStr);

        if (isNonOperating || isHoliday) {
          console.log(`[CRON] Hoje (${todayStr}, dia da semana: ${dayOfWeek}) não é dia útil/de funcionamento para a empresa "${tenant.name}". Notificação de rota atualizada ignorada.`);
          continue;
        }

        await notificationService.createNotification({
          tenantId: tenant.id,
          title: 'Rota de Manutenção Atualizada',
          message: 'Os cronogramas e rotas de manutenção industrial foram atualizados. Verifique suas tarefas pendentes.',
          type: 'EXECUTION',
          targetAudience: 'ADMINS_AND_TECHS'
        });
        console.log(`[CRON] Notificação de rota atualizada disparada para a empresa "${tenant.name}".`);
      }
    } catch (pushErr) {
      console.error('[CRON] Erro ao criar notificações de cronograma para as empresas:', pushErr);
    }

  } catch (error) {
    console.log = originalLog;
    console.error = originalError;
    console.error('[CRON] Erro crítico ao executar rotina diária:', error);
    saveCronLog('ERROR', `Erro crítico: ${error.message || error}`, logLines);
  } finally {
    if (hasLock) {
      try {
        await prisma.$queryRawUnsafe(`SELECT pg_advisory_unlock(${CRON_ADVISORY_LOCK_ID});`);
      } catch (unlockErr) {
        // silencioso
      }
    }
    if (require.main === module) {
      await prisma.$disconnect();
    }
  }
}

// Se executado diretamente pelo terminal
if (require.main === module) {
  runDailyCron();
}

module.exports = {
  runDailyCron
};
