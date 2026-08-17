/**
 * Lubcron Daily Summary & Morning Technical Planning Cron Script
 * 
 * Scheduled to run every 1 hour (via Crontab `0 * * * *` or internal Node interval).
 * Uses America/Bahia timezone.
 * 
 * Execution Windows & Logic:
 * 1. NIGHT WINDOW (~19:00, ±30m):
 *    - Sends Daily Shift Summary to Administrators (tasks executed, overdue, failures, reprogrammings, alerts).
 *    - Sends personalized shift summary to Technicians based on assigned areas (allowedAssets).
 *    - Throttled so it executes only once per day.
 * 
 * 2. MORNING WINDOW (~08:00, ±30m):
 *    - Runs every day, INCLUSIVE on non-working days and holidays.
 *    - Analyzes low-frequency activities (>= 45 days) that fall on non-working days (weekends / holidays)
 *      over the next 45 days, as well as very high-frequency interventions (>= 180 days / annual).
 *    - Highlights key equipment with large periodicities.
 *    - INTELLIGENT FREQUENCY / ANTI-SPAM:
 *      * Dispatches on Mondays (weekly planning kick-off).
 *      * Dispatches every 5 days if non-working activities are pending.
 *      * Dispatches immediately if an urgent activity is due within 3 days.
 *      * Does not spam users daily with the same repetitive alerts.
 * 
 * 3. OUTSIDE WINDOWS:
 *    - Gracefully exits with a concise log line unless triggered manually with force=true.
 */

const { prisma } = require('../config/db');
const { saveCronLog } = require('../utils/cronLogger');
const notificationService = require('../services/notificationService');

/**
 * Returns current date and time parts in America/Bahia timezone.
 */
function getBahiaDateTime() {
  const now = new Date();
  const formatter = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Bahia',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  });
  const parts = formatter.formatToParts(now);
  const getPart = (type) => parts.find(p => p.type === type)?.value;
  
  const year = getPart('year');
  const month = getPart('month');
  const day = getPart('day');
  const hour = parseInt(getPart('hour') || '0', 10);
  const minute = parseInt(getPart('minute') || '0', 10);
  const dateStr = `${year}-${month}-${day}`;

  // Day of week: 0 = Domingo, 1 = Segunda, 2 = Terça, ..., 6 = Sábado
  const midDay = new Date(`${dateStr}T12:00:00`);
  const dayOfWeek = midDay.getDay();

  return {
    dateStr,
    hour,
    minute,
    dayOfWeek,
    now
  };
}

/**
 * Helper to add days to a date formatted as YYYY-MM-DD
 */
function addDaysToDateStr(dateStr, days) {
  const d = new Date(dateStr + 'T12:00:00');
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Format day of week name in Portuguese
 */
function getDayOfWeekName(dayIndex) {
  const names = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
  return names[dayIndex] || 'Dia não-útil';
}

/**
 * Main execution function
 * @param {string|null} targetTenantId - Optional tenant ID to restrict execution
 * @param {object} options - Optional execution parameters { force: boolean, mode: 'night'|'morning'|'all'|'auto' }
 */
async function runDailySummaryCron(targetTenantId = null, options = {}) {
  const logLines = [];
  const originalLog = console.log;
  const originalError = console.error;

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

  const bahiaTime = getBahiaDateTime();
  const { dateStr: todayStr, hour, minute, dayOfWeek } = bahiaTime;

  console.log(`[DAILY_SUMMARY_CRON] Invocado às ${todayStr} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} (America/Bahia, Dia da semana: ${dayOfWeek} - ${getDayOfWeekName(dayOfWeek)})`);

  // Window detection
  // Night window: 18:30 to 19:30 or hour 19
  const isNightWindow = (hour === 18 && minute >= 30) || hour === 19 || (hour === 20 && minute === 0);
  
  // Morning window: 07:30 to 08:30 or hour 8
  const isMorningWindow = (hour === 7 && minute >= 30) || hour === 8 || (hour === 9 && minute === 0);

  const force = Boolean(options && options.force);
  const mode = (options && options.mode) || 'auto';

  const shouldRunNight = force || mode === 'night' || mode === 'all' || (mode === 'auto' && isNightWindow);
  const shouldRunMorning = force || mode === 'morning' || mode === 'all' || (mode === 'auto' && isMorningWindow);

  if (!shouldRunNight && !shouldRunMorning) {
    const skipMsg = `[DAILY_SUMMARY_CRON] Fora das janelas ativas (19h para resumo diário e 08h para planejamento técnico). Horário atual: ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}. Encerrando sem ações pendentes.`;
    console.log(skipMsg);
    
    console.log = originalLog;
    console.error = originalError;

    return {
      success: true,
      skipped: true,
      reason: 'outside_active_windows',
      currentTime: `${todayStr} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
      logLines
    };
  }

  // Start & end of today in Bahia (UTC-3)
  const todayStart = new Date(`${todayStr}T00:00:00.000-03:00`);
  const todayEnd = new Date(`${todayStr}T23:59:59.999-03:00`);

  let totalAdminNightNotifs = 0;
  let totalTechNightNotifs = 0;
  let totalAdminMorningNotifs = 0;
  let totalTechMorningNotifs = 0;
  let processedTenants = 0;

  try {
    const tenantWhere = targetTenantId ? { id: targetTenantId } : {};
    const tenants = await prisma.tenant.findMany({
      where: tenantWhere,
      include: {
        holidays: true
      }
    });

    console.log(`[DAILY_SUMMARY_CRON] Processando ${tenants.length} empresa(s)...`);

    for (const tenant of tenants) {
      const tenantId = tenant.id;
      const tenantName = tenant.name || 'Empresa';
      console.log(`\n====================================================`);
      console.log(`[DAILY_SUMMARY_CRON] Analisando Empresa: ${tenantName} (${tenantId})`);

      // Determine operating days and holiday status
      let operatingDays = [1, 2, 3, 4, 5]; // Default: Segunda a Sexta
      try {
        if (tenant.operatingDays) {
          operatingDays = typeof tenant.operatingDays === 'string'
            ? JSON.parse(tenant.operatingDays)
            : tenant.operatingDays;
        }
      } catch (e) {}

      const isNonOperatingToday = !operatingDays.includes(dayOfWeek);
      const isHolidayToday = tenant.holidays && tenant.holidays.some(h => h.date === todayStr);

      // =======================================================================
      // 1. ROTINA DA NOITE (~19h) - RESUMO DIÁRIO DE TURNO
      // =======================================================================
      if (shouldRunNight) {
        console.log(`\n[DAILY_SUMMARY_CRON] --- [JANELA 19h] Verificando Resumo de Turno / Fim de Dia ---`);

        // Check if admin summary already sent today for this tenant to prevent duplication
        const alreadySentAdminToday = await prisma.notification.findFirst({
          where: {
            tenantId,
            type: 'DAILY_SUMMARY',
            createdAt: { gte: todayStart }
          }
        });

        if (alreadySentAdminToday && !force) {
          console.log(`[DAILY_SUMMARY_CRON] Resumo Diário já foi enviado hoje para os administradores da empresa "${tenantName}". Pulando para evitar repetição.`);
        } else if (isNonOperatingToday || isHolidayToday) {
          console.log(`[DAILY_SUMMARY_CRON] Hoje (${todayStr}) é dia não-útil/feriado para "${tenantName}". Verificando se houve execuções avulsas...`);
          const execCountToday = await prisma.execution.count({
            where: { tenantId, performedAt: { gte: todayStart } }
          });
          if (execCountToday === 0) {
            console.log(`[DAILY_SUMMARY_CRON] Nenhuma atividade realizada em dia não-útil. Resumo da noite dispensado.`);
          } else {
            console.log(`[DAILY_SUMMARY_CRON] Houve ${execCountToday} atividade(s) realizada(s) em plantão/dia não-útil. Gerando resumo especial.`);
          }
        }

        // Fetch execution metrics
        const executionsToday = await prisma.execution.findMany({
          where: {
            tenantId,
            performedAt: { gte: todayStart }
          }
        });

        const executedCount = executionsToday.filter(e => e.status === 'EXECUTED').length;
        const failedCount = executionsToday.filter(e => e.status === 'NOT_EXECUTED').length;
        const execReprogrammedCount = executionsToday.filter(e => e.status === 'REPROGRAMMED').length;

        const taskActionsToday = await prisma.taskAction.findMany({
          where: {
            tenantId,
            performedAt: { gte: todayStart }
          }
        });
        const actionReprogrammedCount = taskActionsToday.filter(a => a.action === 'REPROGRAM' || a.action === 'CANCEL').length;
        const totalReprogrammed = execReprogrammedCount + actionReprogrammedCount;

        const overdueTasks = await prisma.scheduledTask.findMany({
          where: {
            tenantId,
            OR: [
              { status: 'ATRASADA' },
              { status: 'PENDENTE', date: { lt: todayStr } }
            ],
            point: { isDeleted: false, isActive: true }
          }
        });
        const overdueCount = overdueTasks.length;

        const todayPendingTasks = await prisma.scheduledTask.findMany({
          where: {
            tenantId,
            status: 'PENDENTE',
            date: todayStr,
            point: { isDeleted: false, isActive: true }
          }
        });
        const todayPendingCount = todayPendingTasks.length;

        const alertsToday = await prisma.equipmentAlert.findMany({
          where: {
            tenantId,
            triggeredAt: { gte: todayStart }
          }
        });
        const alertsCount = alertsToday.length;

        const activeAlerts = await prisma.equipmentAlert.findMany({
          where: {
            tenantId,
            status: { notIn: ['RESOLVED', 'REJECTED'] }
          }
        });

        console.log(`[DAILY_SUMMARY_CRON] Métricas da Noite: Realizadas=${executedCount}, Atrasadas=${overdueCount}, PendentesHoje=${todayPendingCount}, Falhas=${failedCount}, Reprogramadas=${totalReprogrammed}, AlertasHoje=${alertsCount}`);

        // A. Dispatch Admin Notification if not sent
        if (!alreadySentAdminToday || force) {
          const adminTitle = `Resumo Diário - ${tenantName}`;
          let adminMessage = `Hoje foram realizadas ${executedCount} atividade(s) de lubrificação, ${overdueCount} atrasada(s), ${failedCount} falha(s) e ${totalReprogrammed} reprogramação(ões).`;
          if (alertsCount > 0) {
            adminMessage += ` Ocorrência(s) crítica(s) registradas hoje: ${alertsCount}.`;
          }

          await notificationService.createNotification({
            tenantId,
            title: adminTitle,
            message: adminMessage,
            type: 'DAILY_SUMMARY',
            targetAudience: 'ADMINS_ONLY'
          });
          totalAdminNightNotifs++;
          console.log(`[DAILY_SUMMARY_CRON] [19h] Notificação de Administrador enviada: "${adminMessage}"`);
        }

        // B. Dispatch Technician Shift Summary
        const technicians = await prisma.user.findMany({
          where: { tenantId, role: 'TECHNICIAN' }
        });

        if (technicians.length > 0) {
          const allAreas = await prisma.area.findMany({
            where: { tenantId, isDeleted: false },
            select: { id: true, name: true }
          });
          const allEquipments = await prisma.equipment.findMany({
            where: { tenantId, isDeleted: false },
            select: { id: true, name: true, areaId: true, parentId: true }
          });
          const allPoints = await prisma.lubricationPoint.findMany({
            where: { tenantId, isDeleted: false },
            select: { id: true, name: true, equipmentId: true }
          });

          const areaMap = new Map(allAreas.map(a => [a.id, a.name]));
          const equipMap = new Map(allEquipments.map(e => [e.id, e]));

          for (const tech of technicians) {
            // Check if already sent today to this tech
            const alreadySentTech = await prisma.notification.findFirst({
              where: {
                tenantId,
                userId: tech.id,
                type: 'TECH_SHIFT_SUMMARY',
                createdAt: { gte: todayStart }
              }
            });

            if (alreadySentTech && !force) {
              continue;
            }

            let assignedPointIds = new Set();
            let assignedAreaNames = [];

            if (tech.allowedAssets && tech.allowedAssets.trim().length > 0) {
              const rawAllowed = tech.allowedAssets.split(',').map(s => s.trim()).filter(Boolean);
              const allowedSet = new Set(rawAllowed);

              const matchedAreas = allAreas.filter(a => allowedSet.has(a.id));
              matchedAreas.forEach(a => assignedAreaNames.push(a.name));

              const matchedEquipIds = new Set();
              allEquipments.forEach(eq => {
                const eqAreaId = eq.areaId || eq.parentId;
                if (allowedSet.has(eq.id) || (eqAreaId && allowedSet.has(eqAreaId))) {
                  matchedEquipIds.add(eq.id);
                  if (eqAreaId && areaMap.has(eqAreaId) && !assignedAreaNames.includes(areaMap.get(eqAreaId))) {
                    assignedAreaNames.push(areaMap.get(eqAreaId));
                  }
                }
              });

              allPoints.forEach(pt => {
                if (allowedSet.has(pt.id) || (pt.equipmentId && matchedEquipIds.has(pt.equipmentId))) {
                  assignedPointIds.add(pt.id);
                }
              });
            } else {
              allPoints.forEach(pt => assignedPointIds.add(pt.id));
              allAreas.forEach(a => assignedAreaNames.push(a.name));
            }

            const techPendingCount = todayPendingTasks.filter(t => assignedPointIds.has(t.pointId)).length;
            const techOverdueCount = overdueTasks.filter(t => assignedPointIds.has(t.pointId)).length;
            const techChangesCount = taskActionsToday.filter(a => assignedPointIds.has(a.pointId)).length;
            
            const techAlertsCount = activeAlerts.filter(al => {
              if (al.pointId && assignedPointIds.has(al.pointId)) return true;
              if (al.equipmentId) {
                const eq = equipMap.get(al.equipmentId);
                if (eq && (assignedPointIds.has(al.equipmentId) || (eq.areaId && tech.allowedAssets?.includes(eq.areaId)))) return true;
              }
              return false;
            }).length;

            const areaScopeStr = assignedAreaNames.slice(0, 3).join(', ') + (assignedAreaNames.length > 3 ? ' e outras' : '');

            let techMessage = '';
            if (techPendingCount === 0 && techOverdueCount === 0) {
              techMessage = `Excelente trabalho! Todas as atividades nas suas áreas designadas${areaScopeStr ? ` (${areaScopeStr})` : ''} estão concluídas. Nenhuma pendência em atraso para o seu turno.`;
            } else {
              techMessage = `Você possui ${techPendingCount} atividade(s) pendente(s) e ${techOverdueCount} atrasada(s)${areaScopeStr ? ` nas suas áreas (${areaScopeStr})` : ''}.`;
              if (techChangesCount > 0) {
                techMessage += ` Houve ${techChangesCount} reprogramação/alteração hoje no seu escopo.`;
              }
              if (techAlertsCount > 0) {
                techMessage += ` Há ${techAlertsCount} anomalia(s) ativa(s) na sua área de atuação.`;
              }
            }

            await notificationService.createNotification({
              tenantId,
              title: `Resumo do Turno - ${tech.name || 'Técnico'}`,
              message: techMessage,
              type: 'TECH_SHIFT_SUMMARY',
              userId: tech.id
            });
            totalTechNightNotifs++;
            console.log(`[DAILY_SUMMARY_CRON] [19h] Resumo enviado para Técnico ${tech.name}: "${techMessage}"`);
          }
        }
      }

      // =======================================================================
      // 2. ROTINA DA MANHÃ (~08h) - PLANEJAMENTO TÉCNICO, BAIXA FREQUÊNCIA E DIAS NÃO-ÚTEIS
      // =======================================================================
      if (shouldRunMorning) {
        console.log(`\n[DAILY_SUMMARY_CRON] --- [JANELA 08h] Analisando Planejamento Técnico (Baixa Frequência & Dias Não-Úteis) ---`);
        console.log(`[DAILY_SUMMARY_CRON] Nota: Esta rotina executa diariamente, inclusive em sábados, domingos e feriados.`);

        // 1. Fetch active lubrication points with frequency >= 45 days
        const lowFreqPoints = await prisma.lubricationPoint.findMany({
          where: {
            tenantId,
            isDeleted: false,
            isActive: true,
            frequencyDays: { gte: 45 },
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
            equipment: {
              include: {
                area: true
              }
            },
            lubricant: true
          },
          orderBy: {
            frequencyDays: 'desc'
          }
        });

        console.log(`[DAILY_SUMMARY_CRON] Encontrados ${lowFreqPoints.length} pontos de baixa frequência (>= 45 dias) na empresa "${tenantName}".`);

        // 2. Fetch all existing task actions (cancellations and reprogrammings)
        const allTaskActions = await prisma.taskAction.findMany({
          where: {
            tenantId,
            action: { in: ['CANCEL', 'REPROGRAM'] }
          }
        });
        const taskActionMap = new Map();
        allTaskActions.forEach(ta => {
          taskActionMap.set(`${ta.pointId}_${ta.date}`, ta);
        });

        // 3. Scan the next 45 days horizon for occurrences falling on non-working days
        const horizonDays = 45;
        const nonWorkingOccurrences = [];
        const highCycleOccurrences = []; // Very high cycle (>= 180 days / annual)

        for (let d = 0; d <= horizonDays; d++) {
          const targetDateStr = addDaysToDateStr(todayStr, d);
          const targetDateObj = new Date(targetDateStr + 'T12:00:00');
          const targetDayOfWeek = targetDateObj.getDay();

          const isTargetNonOperating = !operatingDays.includes(targetDayOfWeek);
          const holidayMatch = tenant.holidays ? tenant.holidays.find(h => h.date === targetDateStr) : null;
          const isTargetHoliday = Boolean(holidayMatch);
          const isNonWorkingDay = isTargetNonOperating || isTargetHoliday;

          for (const point of lowFreqPoints) {
            const startBaseStr = point.startDate || '2024-01-01';
            const startBase = startBaseStr.includes('T') ? new Date(startBaseStr) : new Date(startBaseStr + 'T12:00:00');
            startBase.setHours(12, 0, 0, 0);

            const diffMs = targetDateObj.getTime() - startBase.getTime();
            const diffDays = Math.round(diffMs / 86400000);
            const freq = point.frequencyDays || 30;

            const isScheduledOnDate = diffDays >= 0 && (diffDays % freq === 0);

            if (isScheduledOnDate) {
              // Check if exception already registered
              const actionKey = `${point.id}_${targetDateStr}`;
              const existingAction = taskActionMap.get(actionKey);

              // If already reprogrammed or cancelled, it's addressed
              const isHandled = Boolean(existingAction);

              if (isNonWorkingDay && !isHandled) {
                nonWorkingOccurrences.push({
                  pointId: point.id,
                  pointName: point.name,
                  equipmentId: point.equipment?.id,
                  equipmentName: point.equipment?.name || 'Equipamento',
                  areaId: point.equipment?.area?.id,
                  areaName: point.equipment?.area?.name || 'Área Geral',
                  frequencyDays: freq,
                  serviceType: point.serviceType,
                  scheduledDate: targetDateStr,
                  daysFromNow: d,
                  dayOfWeekName: getDayOfWeekName(targetDayOfWeek),
                  isHoliday: isTargetHoliday,
                  holidayName: holidayMatch ? holidayMatch.description : null
                });
              }

              if (freq >= 180 && d <= 30 && !isHandled) {
                highCycleOccurrences.push({
                  pointId: point.id,
                  pointName: point.name,
                  equipmentName: point.equipment?.name || 'Equipamento',
                  areaName: point.equipment?.area?.name || 'Área Geral',
                  frequencyDays: freq,
                  serviceType: point.serviceType,
                  scheduledDate: targetDateStr,
                  daysFromNow: d
                });
              }
            }
          }
        }

        console.log(`[DAILY_SUMMARY_CRON] Atividades de baixa frequência em dias não-úteis nos próximos 45d: ${nonWorkingOccurrences.length}`);
        console.log(`[DAILY_SUMMARY_CRON] Atividades de ciclo longo (>=180d) nos próximos 30d: ${highCycleOccurrences.length}`);

        // =====================================================================
        // INTELLIGENT THROTTLING / ANTI-SPAM LOGIC
        // =====================================================================
        // Fetch the last time morning planning notification was sent to this tenant
        const lastMorningNotif = await prisma.notification.findFirst({
          where: {
            tenantId,
            type: 'TECHNICAL_PLANNING_ALERT'
          },
          orderBy: { createdAt: 'desc' }
        });

        let shouldDispatchMorning = false;
        let dispatchReason = '';

        if (nonWorkingOccurrences.length === 0 && highCycleOccurrences.length === 0) {
          console.log(`[DAILY_SUMMARY_CRON] Nenhuma atividade de baixa frequência em dia não-útil no radar dos próximos 45 dias. Nenhuma notificação necessária.`);
          shouldDispatchMorning = false;
        } else if (force) {
          shouldDispatchMorning = true;
          dispatchReason = 'Disparo forçado manual/teste';
        } else if (!lastMorningNotif) {
          shouldDispatchMorning = true;
          dispatchReason = 'Primeiro disparo do Planejamento Técnico';
        } else {
          // Check if already sent today
          const sentToday = new Date(lastMorningNotif.createdAt) >= todayStart;
          if (sentToday) {
            shouldDispatchMorning = false;
            console.log(`[DAILY_SUMMARY_CRON] Planejamento Técnico já foi notificado hoje (${todayStr}) às ${new Date(lastMorningNotif.createdAt).toLocaleTimeString('pt-BR')}. Pulando.`);
          } else {
            const lastSentDate = new Date(lastMorningNotif.createdAt);
            const diffDaysSinceLast = Math.floor((bahiaTime.now.getTime() - lastSentDate.getTime()) / (1000 * 60 * 60 * 24));

            // Check if there is an urgent non-working activity due in the next 3 days
            const urgentOccurrences = nonWorkingOccurrences.filter(o => o.daysFromNow <= 3);
            const hasUrgent = urgentOccurrences.length > 0;

            if (dayOfWeek === 1) {
              // Monday kick-off: always notify on Mondays
              shouldDispatchMorning = true;
              dispatchReason = 'Segunda-feira (Início do planejamento semanal)';
            } else if (diffDaysSinceLast >= 5) {
              // Throttled interval: at least 5 days passed
              shouldDispatchMorning = true;
              dispatchReason = `Intervalo inteligente de 5 dias atingido (${diffDaysSinceLast} dias desde a última notificação)`;
            } else if (hasUrgent) {
              // Critical urgency: activity approaching within 3 days
              shouldDispatchMorning = true;
              dispatchReason = `Alerta Crítico: Atividade em dia não-útil prevista nos próximos ${urgentOccurrences[0].daysFromNow} dia(s)`;
            } else {
              shouldDispatchMorning = false;
              console.log(`[DAILY_SUMMARY_CRON] Notificação de Planejamento Técnico suspensa hoje para evitar repetição excessiva (última enviada há ${diffDaysSinceLast} dia(s)). Próximo disparo programado para Segunda-feira ou em 5 dias.`);
            }
          }
        }

        if (shouldDispatchMorning) {
          console.log(`[DAILY_SUMMARY_CRON] [DISPARO MATINAL] Motivo: ${dispatchReason}`);

          // Find top highlighted equipment (largest frequency or most imminent)
          let topItem = null;
          if (nonWorkingOccurrences.length > 0) {
            topItem = nonWorkingOccurrences.reduce((max, cur) => cur.frequencyDays > max.frequencyDays ? cur : max, nonWorkingOccurrences[0]);
          } else if (highCycleOccurrences.length > 0) {
            topItem = highCycleOccurrences.reduce((max, cur) => cur.frequencyDays > max.frequencyDays ? cur : max, highCycleOccurrences[0]);
          }

          // Build Admin Message
          const title = `Planejamento Técnico • ${tenantName}`;
          let message = '';

          if (nonWorkingOccurrences.length > 0) {
            message = `Identificamos ${nonWorkingOccurrences.length} atividade(s) de baixa frequência (≥45d) previstas para dias não-úteis/feriados nos próximos 45 dias.`;
            if (topItem) {
              message += ` Destaque: ${topItem.equipmentName} (${topItem.pointName} - ${topItem.frequencyDays}d em ${topItem.scheduledDate}).`;
            }
            message += ` Acesse o Planejamento Técnico nos Relatórios para antecipar ou postergar.`;
          } else if (highCycleOccurrences.length > 0) {
            message = `Aviso Preventivo: Há ${highCycleOccurrences.length} intervenção(ões) de ciclo longo (≥180d) programadas para os próximos 30 dias`;
            if (topItem) {
              message += `, incluindo ${topItem.equipmentName} (${topItem.frequencyDays}d em ${topItem.scheduledDate}).`;
            }
            message += `. Prepare insumos e paradas com antecedência.`;
          }

          await notificationService.createNotification({
            tenantId,
            title,
            message,
            type: 'TECHNICAL_PLANNING_ALERT',
            targetAudience: 'ADMINS_ONLY'
          });
          totalAdminMorningNotifs++;
          console.log(`[DAILY_SUMMARY_CRON] [08h] Notificação de Planejamento enviada aos Administradores: "${message}"`);

          // Technicians notification (tailored for their allowed areas)
          const technicians = await prisma.user.findMany({
            where: { tenantId, role: 'TECHNICIAN' }
          });

          for (const tech of technicians) {
            let techAssignedAreas = [];
            let techNonWorking = [];

            if (tech.allowedAssets && tech.allowedAssets.trim().length > 0) {
              const rawAllowed = tech.allowedAssets.split(',').map(s => s.trim()).filter(Boolean);
              const allowedSet = new Set(rawAllowed);

              techNonWorking = nonWorkingOccurrences.filter(o => 
                allowedSet.has(o.pointId) || allowedSet.has(o.equipmentId) || allowedSet.has(o.areaId)
              );
            } else {
              techNonWorking = nonWorkingOccurrences;
            }

            if (techNonWorking.length > 0) {
              const techAreaNames = Array.from(new Set(techNonWorking.map(o => o.areaName)));
              const areaScopeStr = techAreaNames.slice(0, 2).join(', ') + (techAreaNames.length > 2 ? ' e outras' : '');

              const techTitle = `Planejamento de Atividades - ${tech.name || 'Técnico'}`;
              const techMessage = `Você possui ${techNonWorking.length} atividade(s) de baixa frequência previstas em dias não-úteis nas suas áreas (${areaScopeStr}) nos próximos 45 dias. Verifique o cronograma com a supervisão.`;

              await notificationService.createNotification({
                tenantId,
                title: techTitle,
                message: techMessage,
                type: 'TECH_PLANNING_ALERT',
                userId: tech.id
              });
              totalTechMorningNotifs++;
              console.log(`[DAILY_SUMMARY_CRON] [08h] Notificação de Planejamento enviada ao Técnico ${tech.name}: "${techMessage}"`);
            }
          }
        }
      }

      processedTenants++;
    }

    console.log = originalLog;
    console.error = originalError;

    const summaryMsg = `Rotina de Cron concluída: ${processedTenants} empresa(s) processadas. Resumos Noite: [Admins: ${totalAdminNightNotifs}, Técnicos: ${totalTechNightNotifs}]. Alertas Manhã (Planejamento): [Admins: ${totalAdminMorningNotifs}, Técnicos: ${totalTechMorningNotifs}].`;
    saveCronLog('SUCCESS', summaryMsg, logLines);
    console.log(`[DAILY_SUMMARY_CRON] ${summaryMsg}`);

    return {
      success: true,
      processedTenants,
      nightStats: {
        adminNotifs: totalAdminNightNotifs,
        techNotifs: totalTechNightNotifs
      },
      morningStats: {
        adminNotifs: totalAdminMorningNotifs,
        techNotifs: totalTechMorningNotifs
      },
      logLines
    };

  } catch (error) {
    console.log = originalLog;
    console.error = originalError;
    console.error('[DAILY_SUMMARY_CRON] Erro crítico na execução:', error);
    saveCronLog('ERROR', `Erro crítico no Cron Diário/Horário: ${error.message || error}`, logLines);
    return {
      success: false,
      error: error.message || String(error),
      logLines
    };
  }
}

// If called directly from CLI / Crontab: execute and exit
if (require.main === module) {
  runDailySummaryCron(null, { mode: 'auto' })
    .then(() => {
      console.log('[DAILY_SUMMARY_CRON] Execução finalizada.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('[DAILY_SUMMARY_CRON] Falha fatal:', err);
      process.exit(1);
    });
}

module.exports = {
  runDailySummaryCron,
  getBahiaDateTime
};

