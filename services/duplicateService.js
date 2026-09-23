const { prisma } = require('../config/db');
const cache = require('../utils/cache');

function getBahiaDate(dateVal) {
  if (!dateVal) return '';
  try {
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) return String(dateVal).substring(0, 10);
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Bahia',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(d);
  } catch (e) {
    return String(dateVal).substring(0, 10);
  }
}

function invalidateTenantExecutionCache(tenantId) {
  if (!tenantId) return;
  try {
    cache.delByPrefix(`${tenantId}:executions:`);
  } catch (e) {
    console.error('Erro ao invalidar cache:', e);
  }
}

/**
 * Extracts normalized full hierarchy metadata for any record/point
 */
function extractHierarchy(item) {
  const point = item.point;
  const equipment = point?.equipment;
  const area = equipment?.area;
  const lubricant = point?.lubricant;

  return {
    tenantId: item.tenantId,
    tenantName: item.tenant?.name || 'Empresa',
    tenantCompanyId: item.tenant?.companyId || '',
    areaId: area?.id || '',
    areaName: item.areaName || area?.name || 'Área Principal',
    equipmentId: equipment?.id || '',
    equipmentName: item.equipmentName || equipment?.name || 'Equipamento',
    equipmentTag: equipment?.tag || '',
    pointId: item.pointId,
    pointName: item.pointName || point?.name || 'Ponto de Lubrificação',
    pointOrderIndex: point?.orderIndex ?? null,
    serviceType: item.serviceType || point?.serviceType || 'LUBRIFICAÇÃO',
    activityType: item.activityType || 'LUBRIFICAÇÃO',
    pointType: point?.pointType || 'ROTINA',
    operationState: point?.operationState || 'EM_OPERACAO',
    requiresDeenergization: item.requiresDeenergization !== undefined 
      ? item.requiresDeenergization 
      : (point?.requiresDeenergization || false),
    frequencyDays: point?.frequencyDays || null,
    plannedQuantity: point?.quantity !== undefined ? point?.quantity : null,
    plannedQuantityUnit: point?.quantityUnit || 'g',
    lubricantId: lubricant?.id || point?.lubricantId || '',
    lubricantName: item.lubricantName || lubricant?.name || '',
    lubricantManufacturer: item.manufacturer || lubricant?.manufacturer || '',
    lubricantType: lubricant?.type || 'GREASE',
    lubricantUnit: item.lubricantUnit || lubricant?.quantityUnit || 'g',
    pricePerUnit: item.pricePerUnit || lubricant?.pricePerUnit || 0
  };
}

/**
 * Assigns a completeness score to execution records to identify which one to keep
 */
function scoreExecutionRecord(rec) {
  let score = 0;
  if (rec.photoUrl && rec.photoUrl.trim().length > 0) score += 60;
  if (rec.status === 'EXECUTED') score += 25;
  if (rec.temperature !== null && rec.temperature !== undefined) score += 15;
  if (rec.duration && Number(rec.duration) > 0) score += 10;
  if (rec.failureReason && rec.failureReason.trim().length > 0) score += 10;
  if (rec.wasDeenergized !== null && rec.wasDeenergized !== undefined) score += 5;
  if (rec.technicianName && !rec.technicianName.toLowerCase().includes('campo') && rec.technicianName.toLowerCase() !== 'técnico') {
    score += 5;
  }
  return score;
}

class DuplicateService {
  /**
   * Scans the database to identify duplicate executions, delayed actions, or scheduled tasks
   */
  async findDuplicates({ tenantId, startDate, endDate, category = 'all', search = '' }) {
    const isAllTenants = !tenantId || tenantId === 'all';
    const normalizedSearch = (search || '').toLowerCase().trim();

    const results = {
      summary: {
        totalDuplicateGroups: 0,
        totalExcessRecords: 0,
        totalExcessCost: 0,
        excessQuantities: {}, // unit -> qty
        duplicateExecutionsCount: 0,
        duplicateActionsCount: 0,
        duplicateScheduledCount: 0
      },
      groups: []
    };

    // -------------------------------------------------------------
    // 1. Audit Duplicates in EXECUTIONS
    // -------------------------------------------------------------
    if (category === 'all' || category === 'executions') {
      const execWhere = {};
      if (!isAllTenants) {
        execWhere.tenantId = tenantId;
      }
      if (startDate || endDate) {
        execWhere.performedAt = {};
        if (startDate) {
          execWhere.performedAt.gte = new Date(`${startDate}T00:00:00.000Z`);
        }
        if (endDate) {
          execWhere.performedAt.lte = new Date(`${endDate}T23:59:59.999Z`);
        }
      }

      const executions = await prisma.execution.findMany({
        where: execWhere,
        include: {
          point: {
            include: {
              equipment: {
                include: { area: true }
              },
              lubricant: true
            }
          },
          tenant: {
            select: { id: true, name: true, companyId: true }
          }
        },
        orderBy: { performedAt: 'desc' }
      });

      // Group by tenantId + pointId + date (Bahia YYYY-MM-DD)
      const execMap = new Map();
      for (const exec of executions) {
        const dateStr = getBahiaDate(exec.performedAt);
        const groupKey = `${exec.tenantId}__${exec.pointId}__${dateStr}`;
        if (!execMap.has(groupKey)) {
          execMap.set(groupKey, []);
        }
        execMap.get(groupKey).push(exec);
      }

      for (const [key, records] of execMap.entries()) {
        if (records.length <= 1) continue;

        const first = records[0];
        const hierarchy = extractHierarchy(first);
        const pointName = hierarchy.pointName;
        const equipmentName = hierarchy.equipmentName;
        const equipmentTag = hierarchy.equipmentTag;
        const areaName = hierarchy.areaName;
        const tenantName = hierarchy.tenantName;
        const dateStr = getBahiaDate(first.performedAt);

        // Search filtering
        if (normalizedSearch) {
          const matchTarget = `${pointName} ${equipmentName} ${equipmentTag} ${areaName} ${tenantName} ${dateStr} ${records.map(r => r.technicianName).join(' ')}`.toLowerCase();
          if (!matchTarget.includes(normalizedSearch)) {
            continue;
          }
        }

        // Rank records to determine which one to keep
        const scoredRecords = records.map(r => ({
          ...r,
          score: scoreExecutionRecord(r)
        })).sort((a, b) => {
          if (b.score !== a.score) return b.score - a.score;
          // If score tied, keep earliest recorded timestamp
          return new Date(a.performedAt).getTime() - new Date(b.performedAt).getTime();
        });

        // Mark primary recommended vs duplicates
        const formattedRecords = scoredRecords.map((rec, idx) => ({
          id: rec.id,
          pointId: rec.pointId,
          tenantId: rec.tenantId,
          status: rec.status,
          failureReason: rec.failureReason,
          photoUrl: rec.photoUrl,
          performedAt: rec.performedAt,
          technicianName: rec.technicianName,
          quantity: rec.quantity,
          duration: rec.duration,
          temperature: rec.temperature,
          wasDeenergized: rec.wasDeenergized,
          pricePerUnit: rec.pricePerUnit || 0,
          totalPrice: rec.totalPrice || 0,
          lubricantName: rec.lubricantName || rec.point?.lubricant?.name || '',
          lubricantUnit: rec.lubricantUnit || rec.point?.lubricant?.quantityUnit || 'g',
          score: rec.score,
          isRecommendedKeep: idx === 0,
          isDuplicate: idx > 0,
          hierarchy: extractHierarchy(rec)
        }));

        const excessItems = formattedRecords.slice(1);
        let groupExcessCost = 0;
        let groupExcessQty = 0;
        const unit = formattedRecords[0].lubricantUnit || 'g';

        for (const item of excessItems) {
          groupExcessCost += (Number(item.totalPrice) || 0);
          const rawQty = parseFloat(String(item.quantity || '0').replace(',', '.'));
          if (!isNaN(rawQty) && rawQty > 0) {
            groupExcessQty += rawQty;
            results.summary.excessQuantities[unit] = (results.summary.excessQuantities[unit] || 0) + rawQty;
          }
        }

        results.summary.totalDuplicateGroups += 1;
        results.summary.totalExcessRecords += excessItems.length;
        results.summary.duplicateExecutionsCount += excessItems.length;
        results.summary.totalExcessCost += groupExcessCost;

        results.groups.push({
          groupId: `exec__${key}`,
          category: 'executions',
          categoryLabel: 'Execução de Lubrificação',
          date: dateStr,
          pointId: first.pointId,
          pointName,
          equipmentName,
          equipmentTag,
          areaName,
          tenantId: first.tenantId,
          tenantName,
          hierarchy,
          recordsCount: records.length,
          excessRecordsCount: excessItems.length,
          groupExcessCost,
          groupExcessQty,
          unit,
          records: formattedRecords
        });
      }
    }

    // -------------------------------------------------------------
    // 2. Audit Duplicates in TASK ACTIONS (Atrasos / Reprogramações)
    // -------------------------------------------------------------
    if (category === 'all' || category === 'actions') {
      const actionWhere = {};
      if (!isAllTenants) {
        actionWhere.tenantId = tenantId;
      }
      if (startDate || endDate) {
        if (startDate && endDate) {
          actionWhere.date = { gte: startDate, lte: endDate };
        } else if (startDate) {
          actionWhere.date = { gte: startDate };
        } else if (endDate) {
          actionWhere.date = { lte: endDate };
        }
      }

      const actions = await prisma.taskAction.findMany({
        where: actionWhere,
        include: {
          point: {
            include: {
              equipment: {
                include: { area: true }
              },
              lubricant: true
            }
          },
          tenant: {
            select: { id: true, name: true, companyId: true }
          }
        },
        orderBy: { performedAt: 'desc' }
      });

      const actionMap = new Map();
      for (const act of actions) {
        const groupKey = `${act.tenantId}__${act.pointId}__${act.date}__${act.action}`;
        if (!actionMap.has(groupKey)) {
          actionMap.set(groupKey, []);
        }
        actionMap.get(groupKey).push(act);
      }

      for (const [key, records] of actionMap.entries()) {
        if (records.length <= 1) continue;

        const first = records[0];
        const hierarchy = extractHierarchy(first);
        const pointName = hierarchy.pointName;
        const equipmentName = hierarchy.equipmentName;
        const equipmentTag = hierarchy.equipmentTag;
        const areaName = hierarchy.areaName;
        const tenantName = hierarchy.tenantName;
        const dateStr = first.date;

        if (normalizedSearch) {
          const matchTarget = `${pointName} ${equipmentName} ${equipmentTag} ${areaName} ${tenantName} ${dateStr} ${records.map(r => r.userName).join(' ')} ${records.map(r => r.reason).join(' ')}`.toLowerCase();
          if (!matchTarget.includes(normalizedSearch)) {
            continue;
          }
        }

        // Sort by longest reason or latest timestamp
        const sorted = records.sort((a, b) => {
          const rA = (a.reason || '').length;
          const rB = (b.reason || '').length;
          if (rB !== rA) return rB - rA;
          return new Date(b.performedAt).getTime() - new Date(a.performedAt).getTime();
        });

        const formattedRecords = sorted.map((rec, idx) => ({
          id: rec.id,
          pointId: rec.pointId,
          tenantId: rec.tenantId,
          action: rec.action,
          reason: rec.reason,
          date: rec.date,
          reprogrammedToDate: rec.reprogrammedToDate,
          userName: rec.userName,
          performedAt: rec.performedAt,
          isRecommendedKeep: idx === 0,
          isDuplicate: idx > 0,
          hierarchy: extractHierarchy(rec)
        }));

        const excessItems = formattedRecords.slice(1);
        results.summary.totalDuplicateGroups += 1;
        results.summary.totalExcessRecords += excessItems.length;
        results.summary.duplicateActionsCount += excessItems.length;

        results.groups.push({
          groupId: `action__${key}`,
          category: 'actions',
          categoryLabel: first.action === 'REPROGRAM' ? 'Reprogramação de Atraso' : 'Cancelamento de Rota',
          date: dateStr,
          pointId: first.pointId,
          pointName,
          equipmentName,
          equipmentTag,
          areaName,
          tenantId: first.tenantId,
          tenantName,
          hierarchy,
          recordsCount: records.length,
          excessRecordsCount: excessItems.length,
          groupExcessCost: 0,
          groupExcessQty: 0,
          unit: '',
          records: formattedRecords
        });
      }
    }

    // -------------------------------------------------------------
    // 3. Audit Duplicates in SCHEDULED TASKS
    // -------------------------------------------------------------
    if (category === 'all' || category === 'scheduled') {
      const schedWhere = {};
      if (!isAllTenants) {
        schedWhere.tenantId = tenantId;
      }
      if (startDate || endDate) {
        if (startDate && endDate) {
          schedWhere.date = { gte: startDate, lte: endDate };
        } else if (startDate) {
          schedWhere.date = { gte: startDate };
        } else if (endDate) {
          schedWhere.date = { lte: endDate };
        }
      }

      const scheduled = await prisma.scheduledTask.findMany({
        where: schedWhere,
        include: {
          point: {
            include: {
              equipment: {
                include: { area: true }
              },
              lubricant: true
            }
          },
          tenant: {
            select: { id: true, name: true, companyId: true }
          }
        },
        orderBy: { updatedAt: 'desc' }
      });

      const schedMap = new Map();
      for (const t of scheduled) {
        const groupKey = `${t.tenantId}__${t.pointId}__${t.date}`;
        if (!schedMap.has(groupKey)) {
          schedMap.set(groupKey, []);
        }
        schedMap.get(groupKey).push(t);
      }

      for (const [key, records] of schedMap.entries()) {
        if (records.length <= 1) continue;

        const first = records[0];
        const hierarchy = extractHierarchy(first);
        const pointName = hierarchy.pointName;
        const equipmentName = hierarchy.equipmentName;
        const equipmentTag = hierarchy.equipmentTag;
        const areaName = hierarchy.areaName;
        const tenantName = hierarchy.tenantName;
        const dateStr = first.date;

        if (normalizedSearch) {
          const matchTarget = `${pointName} ${equipmentName} ${equipmentTag} ${areaName} ${tenantName} ${dateStr}`.toLowerCase();
          if (!matchTarget.includes(normalizedSearch)) {
            continue;
          }
        }

        // Sort: EXECUTADA > REPROGRAMADA > ATRASADA > PENDENTE, then newest
        const statusPriority = {
          'EXECUTADA': 50,
          'EXECUTED': 50,
          'REPROGRAMADA': 40,
          'CANCELADA': 30,
          'ATRASADA': 20,
          'PENDENTE': 10
        };

        const sorted = records.sort((a, b) => {
          const pA = statusPriority[a.status] || 0;
          const pB = statusPriority[b.status] || 0;
          if (pB !== pA) return pB - pA;
          return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
        });

        const formattedRecords = sorted.map((rec, idx) => ({
          id: rec.id,
          pointId: rec.pointId,
          tenantId: rec.tenantId,
          date: rec.date,
          status: rec.status,
          reprogrammedTo: rec.reprogrammedTo,
          createdAt: rec.createdAt,
          updatedAt: rec.updatedAt,
          isRecommendedKeep: idx === 0,
          isDuplicate: idx > 0,
          hierarchy: extractHierarchy(rec)
        }));

        const excessItems = formattedRecords.slice(1);
        results.summary.totalDuplicateGroups += 1;
        results.summary.totalExcessRecords += excessItems.length;
        results.summary.duplicateScheduledCount += excessItems.length;

        results.groups.push({
          groupId: `sched__${key}`,
          category: 'scheduled',
          categoryLabel: 'Tarefa Agendada no Cronograma',
          date: dateStr,
          pointId: first.pointId,
          pointName,
          equipmentName,
          equipmentTag,
          areaName,
          tenantId: first.tenantId,
          tenantName,
          hierarchy,
          recordsCount: records.length,
          excessRecordsCount: excessItems.length,
          groupExcessCost: 0,
          groupExcessQty: 0,
          unit: '',
          records: formattedRecords
        });
      }
    }

    // Sort groups by date desc
    results.groups.sort((a, b) => (b.date || '').localeCompare(a.date || ''));

    return results;
  }

  /**
   * Deletes a single duplicate record by type and ID
   */
  async deleteDuplicateRecord(type, id) {
    if (!type || !id) {
      throw new Error('Parâmetros type e id são obrigatórios.');
    }

    if (type === 'execution' || type === 'executions') {
      const record = await prisma.execution.findUnique({
        where: { id },
        include: { point: { include: { lubricant: true } } }
      });
      if (!record) {
        throw new Error('Registro de execução não encontrado.');
      }

      const tenantId = record.tenantId;

      // Check if this execution had stock tracked and if we can restore inventory
      if (record.status === 'EXECUTED' && record.point?.lubricant?.trackStock) {
        const rawQty = parseFloat(String(record.quantity || '0').replace(',', '.'));
        if (!isNaN(rawQty) && rawQty > 0 && record.point.lubricantId) {
          try {
            await prisma.lubricant.update({
              where: { id: record.point.lubricantId },
              data: { currentStock: { increment: rawQty } }
            });

            // Find and delete matching duplicate STOCK_OUT sustainability log
            const matchingLog = await prisma.sustainabilityLog.findFirst({
              where: {
                lubricantId: record.point.lubricantId,
                tenantId: tenantId,
                type: 'STOCK_OUT',
                quantity: rawQty
              },
              orderBy: { performedAt: 'desc' }
            });

            if (matchingLog) {
              await prisma.sustainabilityLog.delete({ where: { id: matchingLog.id } });
            }
          } catch (e) {
            console.error('Erro ao reajustar estoque ao deletar execução duplicada:', e);
          }
        }
      }

      await prisma.execution.delete({ where: { id } });
      invalidateTenantExecutionCache(tenantId);

      return {
        success: true,
        message: 'Registro de execução duplicado excluído com sucesso.',
        deletedId: id,
        tenantId
      };
    }

    if (type === 'action' || type === 'actions') {
      const record = await prisma.taskAction.findUnique({ where: { id } });
      if (!record) {
        throw new Error('Registro de ação/atraso não encontrado.');
      }
      const tenantId = record.tenantId;
      await prisma.taskAction.delete({ where: { id } });
      invalidateTenantExecutionCache(tenantId);

      return {
        success: true,
        message: 'Registro de ação de atraso duplicado excluído com sucesso.',
        deletedId: id,
        tenantId
      };
    }

    if (type === 'scheduled' || type === 'scheduled_tasks') {
      const record = await prisma.scheduledTask.findUnique({ where: { id } });
      if (!record) {
        throw new Error('Registro de tarefa agendada não encontrado.');
      }
      const tenantId = record.tenantId;
      await prisma.scheduledTask.delete({ where: { id } });
      invalidateTenantExecutionCache(tenantId);

      return {
        success: true,
        message: 'Tarefa agendada duplicada excluída com sucesso.',
        deletedId: id,
        tenantId
      };
    }

    throw new Error(`Tipo de registro desconhecido: ${type}`);
  }

  /**
   * Batch cleans duplicates automatically or by specific IDs
   */
  async cleanDuplicateBatch({ tenantId, startDate, endDate, category, specificIds, autoClean = false }) {
    let deletedExecutionsCount = 0;
    let deletedActionsCount = 0;
    let deletedScheduledCount = 0;
    let recoveredCost = 0;
    const affectedTenants = new Set();

    if (autoClean) {
      // Find all duplicate groups matching the parameters
      const scanResult = await this.findDuplicates({ tenantId, startDate, endDate, category });
      
      for (const group of scanResult.groups) {
        affectedTenants.add(group.tenantId);
        // Delete all records marked as isDuplicate
        const duplicates = group.records.filter(r => r.isDuplicate);
        
        for (const dup of duplicates) {
          try {
            await this.deleteDuplicateRecord(group.category === 'executions' ? 'execution' : group.category === 'actions' ? 'action' : 'scheduled', dup.id);
            if (group.category === 'executions') {
              deletedExecutionsCount += 1;
              recoveredCost += (Number(dup.totalPrice) || 0);
            } else if (group.category === 'actions') {
              deletedActionsCount += 1;
            } else if (group.category === 'scheduled') {
              deletedScheduledCount += 1;
            }
          } catch (e) {
            console.error(`Erro ao deletar duplicata ${dup.id}:`, e);
          }
        }
      }
    } else if (Array.isArray(specificIds) && specificIds.length > 0) {
      for (const item of specificIds) {
        try {
          const res = await this.deleteDuplicateRecord(item.type, item.id);
          if (res.tenantId) affectedTenants.add(res.tenantId);
          if (item.type === 'execution' || item.type === 'executions') deletedExecutionsCount += 1;
          else if (item.type === 'action' || item.type === 'actions') deletedActionsCount += 1;
          else if (item.type === 'scheduled') deletedScheduledCount += 1;
        } catch (e) {
          console.error(`Erro ao deletar registro selecionado ${item.id}:`, e);
        }
      }
    }

    // Invalidate caches for all affected tenants
    for (const tId of affectedTenants) {
      invalidateTenantExecutionCache(tId);
    }

    return {
      success: true,
      deletedExecutionsCount,
      deletedActionsCount,
      deletedScheduledCount,
      totalDeleted: deletedExecutionsCount + deletedActionsCount + deletedScheduledCount,
      recoveredCost,
      affectedTenantsCount: affectedTenants.size
    };
  }
}

module.exports = new DuplicateService();
