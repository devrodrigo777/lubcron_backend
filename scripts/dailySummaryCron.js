/**
 * Lubcron Daily Shift-End Summary Cron Script
 * 
 * Aggregates daily operational activity across the tenant and sends:
 * 1. An operational summary notification for Administrators:
 *    "Hoje foram realizadas X atividades de lubrificação, Y atrasadas, Z falhas e W reprogramação(ões)."
 * 2. Tailored shift summary notifications for Technicians based on their assigned areas/assets (allowedAssets):
 *    - Pending activities in their assigned areas
 *    - Overdue activities in their assigned areas
 *    - Changes/reprogrammings affecting their work
 *    - Open equipment alerts / anomalies in their scope
 * 
 * Can be run via cPanel / Linux Crontab:
 * `node backend/scripts/dailySummaryCron.js`
 */

const { prisma } = require('../config/db');
const { saveCronLog } = require('../utils/cronLogger');
const notificationService = require('../services/notificationService');

// Helper to get today's date formatted as YYYY-MM-DD in America/Bahia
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

async function runDailySummaryCron(targetTenantId = null) {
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

  console.log('[DAILY_SUMMARY_CRON] Iniciando processamento do Resumo Diário / Fim de Turno às:', new Date().toLocaleString('pt-BR'));

  const todayStr = getBahiaDateToday();
  console.log(`[DAILY_SUMMARY_CRON] Data de referência (America/Bahia): ${todayStr}`);

  // Start of day in America/Bahia (UTC-3: 03:00 UTC)
  const todayStart = new Date(`${todayStr}T00:00:00.000-03:00`);
  const todayEnd = new Date(`${todayStr}T23:59:59.999-03:00`);

  let processedTenants = 0;
  let totalAdminNotifs = 0;
  let totalTechNotifs = 0;

  try {
    const tenantWhere = targetTenantId ? { id: targetTenantId } : {};
    const tenants = await prisma.tenant.findMany({ where: tenantWhere });

    console.log(`[DAILY_SUMMARY_CRON] Processando ${tenants.length} empresa(s)...`);

    for (const tenant of tenants) {
      const tenantId = tenant.id;
      const tenantName = tenant.name || 'Lubcron LSA';
      console.log(`\n[DAILY_SUMMARY_CRON] --- Empresa: ${tenantName} (${tenantId}) ---`);

      // 1. Fetch all Executions performed today
      const executionsToday = await prisma.execution.findMany({
        where: {
          tenantId,
          performedAt: {
            gte: todayStart
          }
        }
      });

      const executedCount = executionsToday.filter(e => e.status === 'EXECUTED').length;
      const failedCount = executionsToday.filter(e => e.status === 'NOT_EXECUTED').length;
      const execReprogrammedCount = executionsToday.filter(e => e.status === 'REPROGRAMMED').length;

      // 2. Fetch Task Actions registered today (reprogramming, cancellations)
      const taskActionsToday = await prisma.taskAction.findMany({
        where: {
          tenantId,
          performedAt: {
            gte: todayStart
          }
        }
      });
      const actionReprogrammedCount = taskActionsToday.filter(a => a.actionType === 'REPROGRAM' || a.actionType === 'CANCEL').length;
      const totalReprogrammed = execReprogrammedCount + actionReprogrammedCount;

      // 3. Fetch Overdue Scheduled Tasks in the tenant
      const overdueTasks = await prisma.scheduledTask.findMany({
        where: {
          tenantId,
          OR: [
            { status: 'ATRASADA' },
            {
              status: 'PENDENTE',
              date: { lt: todayStr }
            }
          ],
          point: {
            isDeleted: false
          }
        },
        include: {
          point: {
            include: {
              equipment: true
            }
          }
        }
      });
      const overdueCount = overdueTasks.length;

      // 4. Fetch Pending Scheduled Tasks for today
      const todayPendingTasks = await prisma.scheduledTask.findMany({
        where: {
          tenantId,
          status: 'PENDENTE',
          date: todayStr,
          point: {
            isDeleted: false
          }
        },
        include: {
          point: {
            include: {
              equipment: true
            }
          }
        }
      });
      const todayPendingCount = todayPendingTasks.length;

      // 5. Fetch Critical Equipment Alerts / Anomalies registered today
      const alertsToday = await prisma.equipmentAlert.findMany({
        where: {
          tenantId,
          triggeredAt: {
            gte: todayStart
          }
        }
      });
      const alertsCount = alertsToday.length;

      // 6. Fetch Open Active Alerts (all un-resolved)
      const activeAlerts = await prisma.equipmentAlert.findMany({
        where: {
          tenantId,
          status: {
            notIn: ['RESOLVED', 'REJECTED']
          }
        }
      });

      console.log(`[DAILY_SUMMARY_CRON] Totais Gerais: Realizadas=${executedCount}, Atrasadas=${overdueCount}, PendentesHoje=${todayPendingCount}, Falhas=${failedCount}, Reprogramações=${totalReprogrammed}, AlertasHoje=${alertsCount}`);

      // =========================================================================
      // A. DISPATCH GENERAL ADMIN SUMMARY NOTIFICATION
      // =========================================================================
      const adminTitle = `Resumo Diário - ${tenantName}`;
      let adminMessage = `Hoje foram realizadas ${executedCount} atividades de lubrificação, ${overdueCount} atrasadas, ${failedCount} falhas e ${totalReprogrammed} reprogramação(ões).`;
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
      totalAdminNotifs++;
      console.log(`[DAILY_SUMMARY_CRON] Notificação de Administrador gerada: "${adminMessage}"`);

      // =========================================================================
      // B. FETCH TECHNICIANS AND DISPATCH TAILORED SHIFT NOTIFICATIONS
      // =========================================================================
      const technicians = await prisma.user.findMany({
        where: {
          tenantId,
          role: 'TECHNICIAN'
        }
      });

      if (technicians.length > 0) {
        // Fetch all areas, equipments and points to resolve allowedAssets scope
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

        // Area lookup maps
        const areaMap = new Map(allAreas.map(a => [a.id, a.name]));
        const equipMap = new Map(allEquipments.map(e => [e.id, e]));

        for (const tech of technicians) {
          let assignedPointIds = new Set();
          let assignedAreaNames = [];

          if (tech.allowedAssets && tech.allowedAssets.trim().length > 0) {
            const rawAllowed = tech.allowedAssets.split(',').map(s => s.trim()).filter(Boolean);
            const allowedSet = new Set(rawAllowed);

            // Check matching areas
            const matchedAreas = allAreas.filter(a => allowedSet.has(a.id));
            matchedAreas.forEach(a => assignedAreaNames.push(a.name));

            // Matching equipments (directly or via parent area)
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

            // Matching points
            allPoints.forEach(pt => {
              if (allowedSet.has(pt.id) || (pt.equipmentId && matchedEquipIds.has(pt.equipmentId))) {
                assignedPointIds.add(pt.id);
              }
            });
          } else {
            // Technician has access to all active points
            allPoints.forEach(pt => assignedPointIds.add(pt.id));
            allAreas.forEach(a => assignedAreaNames.push(a.name));
          }

          // Compute technician-scoped metrics
          const techPendingCount = todayPendingTasks.filter(t => assignedPointIds.has(t.pointId)).length;
          const techOverdueCount = overdueTasks.filter(t => assignedPointIds.has(t.pointId)).length;
          const techChangesCount = taskActionsToday.filter(a => assignedPointIds.has(a.pointId)).length;
          
          // Check alerts in technician's scope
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
            techMessage = `Você possui ${techPendingCount} atividade(s) pendente(s) e ${techOverdueCount} atrasada(s)${areaScopeStr ? ` nas suas áreas designadas (${areaScopeStr})` : ''}.`;
            if (techChangesCount > 0) {
              techMessage += ` Houve ${techChangesCount} alteração/reprogramação hoje que afeta o seu escopo.`;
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
          totalTechNotifs++;
          console.log(`[DAILY_SUMMARY_CRON] Resumo de Turno enviado para o Técnico ${tech.name}: "${techMessage}"`);
        }
      }

      processedTenants++;
    }

    // Restore original console log functions
    console.log = originalLog;
    console.error = originalError;

    const summaryMsg = `Resumo Diário concluído: ${processedTenants} empresa(s) processadas, ${totalAdminNotifs} resumos de administradores e ${totalTechNotifs} resumos de técnicos disparados.`;
    saveCronLog('SUCCESS', summaryMsg, logLines);
    console.log(`[DAILY_SUMMARY_CRON] ${summaryMsg}`);

    return {
      success: true,
      processedTenants,
      totalAdminNotifs,
      totalTechNotifs,
      logLines
    };

  } catch (error) {
    console.log = originalLog;
    console.error = originalError;
    console.error('[DAILY_SUMMARY_CRON] Erro crítico ao processar resumo diário:', error);
    saveCronLog('ERROR', `Erro crítico no Resumo Diário: ${error.message || error}`, logLines);
    return {
      success: false,
      error: error.message || String(error),
      logLines
    };
  }
}

// If called directly from command line, execute and exit cleanly
if (require.main === module) {
  runDailySummaryCron()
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
  runDailySummaryCron
};
