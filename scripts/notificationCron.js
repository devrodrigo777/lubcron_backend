/**
 * Lubcron Notification and Overdue Tasks Cron Script
 * 
 * Scheduled to run every 6 hours via Cron:
 * `node /path/to/backend/scripts/notificationCron.js`
 */

const { prisma } = require('../config/db');
const { saveCronLog } = require('../utils/cronLogger');
const notificationService = require('../services/notificationService');

// Helper to get date in America/Bahia timezone formatted as YYYY-MM-DD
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

// Helper to get a future date in America/Bahia timezone formatted as YYYY-MM-DD
function getBahiaDateInFuture(daysInFuture) {
  const date = new Date();
  date.setDate(date.getDate() + daysInFuture);
  const formatter = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Bahia',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });
  const parts = formatter.formatToParts(date);
  const year = parts.find(p => p.type === 'year').value;
  const month = parts.find(p => p.type === 'month').value;
  const day = parts.find(p => p.type === 'day').value;
  return `${year}-${month}-${day}`;
}

async function runNotificationCron() {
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

  console.log('[CRON NOTIF] Iniciando rotina de verificação de notificações às:', new Date().toLocaleString('pt-BR'));

  const todayStr = getBahiaDateToday();
  console.log(`[CRON NOTIF] Data de referência de hoje: ${todayStr}`);

  try {
    // 1. Fetch all tenants
    const tenants = await prisma.tenant.findMany({
      include: {
        _count: {
          select: { users: true }
        }
      }
    });

    console.log(`[CRON NOTIF] Encontradas ${tenants.length} empresas para analisar.`);

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    for (const tenant of tenants) {
      console.log(`\n[CRON NOTIF] Analisando empresa: ${tenant.name} (${tenant.id})`);

      // A) Check custom notification rules
      let rules = [];
      try {
        rules = JSON.parse(tenant.notificationRules || '[]');
      } catch (e) {
        console.error(`[CRON NOTIF] Erro ao decodificar regras de notificação para ${tenant.name}:`, e.message);
        rules = [];
      }

      if (!Array.isArray(rules)) {
        rules = [];
      }

      console.log(`[CRON NOTIF] Regras de notificação configuradas: ${rules.length}`);

      for (const rule of rules) {
        const freq = parseInt(rule.frequencia, 10);
        const aviso = parseInt(rule.aviso, 10);

        if (isNaN(freq) || isNaN(aviso)) {
          console.log(`[CRON NOTIF] Regra inválida encontrada: frequencia=${rule.frequencia}, aviso=${rule.aviso}. Pulando.`);
          continue;
        }

        const targetDateStr = getBahiaDateInFuture(aviso);
        console.log(`[CRON NOTIF] Verificando atividades com frequência ${freq} dias para a data ${targetDateStr} (aviso em ${aviso} dias)...`);

        // Find scheduled tasks matching frequency on that target date
        const matchingTasks = await prisma.scheduledTask.findMany({
          where: {
            tenantId: tenant.id,
            status: 'PENDENTE',
            date: targetDateStr,
            point: {
              frequencyDays: freq,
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
            }
          },
          include: {
            point: true
          }
        });

        if (matchingTasks.length > 0) {
          const title = `Aviso: Atividades Antecipadas (${freq}d)`;
          const message = `Temos ${matchingTasks.length} atividades de frequência ${freq} dias planejadas para daqui a ${aviso} dias (${targetDateStr}).`;

          // Evitar disparar em duplicidade no mesmo dia civil para o mesmo título
          const alreadyNotified = await prisma.notification.findFirst({
            where: {
              tenantId: tenant.id,
              title: title,
              createdAt: {
                gte: todayStart
              }
            }
          });

          if (alreadyNotified) {
            console.log(`[CRON NOTIF] Notificação "${title}" já enviada hoje para ${tenant.name}. Pulando para evitar spam.`);
          } else {
            console.log(`[CRON NOTIF] Enviando notificação: "${title}" - "${message}"`);
            await notificationService.createNotification({
              tenantId: tenant.id,
              title: title,
              message: message,
              type: 'ASSETS',
              targetAudience: 'ADMINS_AND_TECHS'
            });
          }
        } else {
          console.log(`[CRON NOTIF] Nenhuma atividade de frequência ${freq}d encontrada para ${targetDateStr}.`);
        }
      }

      // B) Check delayed/overdue tasks
      console.log(`[CRON NOTIF] Verificando atividades atrasadas...`);
      const delayedTasks = await prisma.scheduledTask.findMany({
        where: {
          tenantId: tenant.id,
          OR: [
            { status: 'ATRASADA' },
            {
              status: 'PENDENTE',
              date: { lt: todayStr }
            }
          ],
          point: {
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
          }
        }
      });

      if (delayedTasks.length > 0) {
        const title = `Alerta: Atividades Atrasadas`;
        const message = `Sua empresa possui ${delayedTasks.length} atividades de lubrificação em atraso no cronograma. Por favor, verifique e registre as execuções.`;

        // Evitar duplicar no mesmo dia civil
        const alreadyNotifiedDelayed = await prisma.notification.findFirst({
          where: {
            tenantId: tenant.id,
            title: title,
            createdAt: {
              gte: todayStart
            }
          }
        });

        if (alreadyNotifiedDelayed) {
          console.log(`[CRON NOTIF] Notificação de atividades atrasadas já enviada hoje para ${tenant.name}. Pulando.`);
        } else {
          console.log(`[CRON NOTIF] Enviando notificação de atrasos: "${title}" - "${message}"`);
          await notificationService.createNotification({
            tenantId: tenant.id,
            title: title,
            message: message,
            type: 'ASSETS',
            targetAudience: 'ADMINS_AND_TECHS'
          });
        }
      } else {
        console.log(`[CRON NOTIF] Nenhuma atividade em atraso localizada.`);
      }
    }

    console.log('[CRON NOTIF] Processamento de verificação concluído com sucesso.');

    // Restore original console logs
    console.log = originalLog;
    console.error = originalError;

    // Save to global logs timeline
    saveCronLog('SUCCESS', `Verificação concluída para ${tenants.length} empresas.`, logLines);

  } catch (error) {
    console.log = originalLog;
    console.error = originalError;
    console.error('[CRON NOTIF] Erro crítico na rotina de verificação:', error);
    saveCronLog('ERROR', `Erro crítico na verificação: ${error.message || error}`, logLines);
  } finally {
    await prisma.$disconnect();
  }
}

// Executa a rotina
runNotificationCron();
