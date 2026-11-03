const { prisma } = require('../config/db');

// Reusable Bahia timezone formatter to avoid costly instantiations in hot loops
const bahiaDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Bahia',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});

function formatBahiaDate(dateInput) {
  if (!dateInput) return '';
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput)) {
    return dateInput;
  }
  try {
    const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
    if (isNaN(d.getTime())) return '';
    return bahiaDateFormatter.format(d);
  } catch (e) {
    return '';
  }
}

async function filterHolidaysAndNonOperatingDays(tasks, tenantId, cachedTenant) {
  if (!tasks || tasks.length === 0) return [];
  const tenant = cachedTenant || await prisma.tenant.findUnique({
    where: { id: tenantId },
    include: { holidays: true }
  });
  if (!tenant) return tasks;

  let operatingDays = [1, 2, 3, 4, 5];
  try {
    if (tenant.operatingDays) {
      operatingDays = JSON.parse(tenant.operatingDays);
    }
  } catch (e) {
    // Keep default
  }

  const holidayDates = new Set((tenant.holidays || []).map(h => h.date));

  return tasks.filter(task => {
    if (
      task.status === 'EXECUTADA' || 
      task.status === 'EXECUTED' || 
      task.status === 'CANCELADA' || 
      task.status === 'REPROGRAMADA'
    ) {
      return true;
    }

    const isHoliday = holidayDates.has(task.date);

    const parts = task.date.split('-');
    const dObj = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10), 12, 0, 0);
    const dayOfWeekNum = dObj.getDay();

    const isOpDay = operatingDays.includes(dayOfWeekNum);

    return !isHoliday && isOpDay;
  });
}

class ExecutionService {
  /**
   * Safe transaction to record a task execution and update the point's lastPerformedAt timestamp.
   */
  async recordExecution(payload) {
    const {
      pointId,
      tenantId,
      status, // EXECUTED, NOT_EXECUTED, REPROGRAMMED
      failureReason,
      photoUrl,
      technicianName,
      technicianId,
      quantity,
      duration,
      temperature,
      wasDeenergized,
      deenergizationJustification,
      wasteQuantity,
      wasteUnitPrice,
      scheduledDate,
      serviceType,
      activityType,
      unitPrice,
      pricePerUnit,
      manufacturer
    } = payload;

    return await prisma.$transaction(async (tx) => {
      // Fetch point and lubricant details inside the transaction first to capture current prices
      const point = await tx.lubricationPoint.findFirst({
        where: { id: pointId, tenantId },
        include: {
          lubricant: true,
          equipment: {
            include: {
              area: true
            }
          }
        }
      });

      // Ensure point exists and is owned by the current tenant
      if (!point || point.tenantId !== tenantId) {
        throw new Error('Ponto de lubrificação não encontrado.');
      }

      const reqUnitPrice = unitPrice ?? pricePerUnit ?? payload.unitPrice ?? payload.pricePerUnit;
      const matchedLubePrice = (reqUnitPrice !== undefined && reqUnitPrice !== null && !isNaN(parseFloat(reqUnitPrice)) && parseFloat(reqUnitPrice) > 0)
        ? parseFloat(reqUnitPrice)
        : (point?.lubricant?.pricePerUnit || 0.0);
      const matchedManufacturer = manufacturer || payload.manufacturer || point?.lubricant?.manufacturer || '';
      const matchedServiceType = serviceType || activityType || payload.serviceType || payload.activityType || point?.serviceType || 'LUBRIFICAÇÃO';
      const qtyVal = parseFloat(quantity) || point?.quantity || 0.0;
      const calculatedTotalPrice = qtyVal * matchedLubePrice;

      // Deduplication prevention: check if an execution was already recorded for this point on this date
      const formatBahiaDate = (dateObj) => {
        return new Intl.DateTimeFormat('en-CA', {
          timeZone: 'America/Bahia',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit'
        }).format(dateObj);
      };
      const cleanDate = scheduledDate ? (scheduledDate.includes('T') ? scheduledDate.split('T')[0] : scheduledDate) : null;
      const dateToUse = cleanDate || formatBahiaDate(new Date());

      const startOfDay = new Date(`${dateToUse}T00:00:00.000-03:00`);
      const endOfDay = new Date(`${dateToUse}T23:59:59.999-03:00`);

      const existingExecution = await tx.execution.findFirst({
        where: {
          pointId,
          tenantId,
          performedAt: {
            gte: startOfDay,
            lte: endOfDay
          }
        },
        orderBy: { performedAt: 'desc' }
      });

      if (existingExecution) {
        if (photoUrl && (!existingExecution.photoUrl || existingExecution.photoUrl.length === 0)) {
          await tx.execution.update({
            where: { id: existingExecution.id },
            data: { photoUrl }
          });
          existingExecution.photoUrl = photoUrl;
        }

        if (existingExecution.status === 'NOT_EXECUTED' && status === 'EXECUTED') {
          await tx.execution.update({
            where: { id: existingExecution.id },
            data: {
              status: 'EXECUTED',
              failureReason: null,
              quantity: String(quantity),
              duration: parseInt(duration || '0', 10),
              temperature: temperature ? parseFloat(temperature) : null,
              wasDeenergized: wasDeenergized !== undefined ? wasDeenergized : null,
              photoUrl: photoUrl || existingExecution.photoUrl
            }
          });

          await tx.lubricationPoint.update({
            where: { id: pointId },
            data: { lastPerformedAt: new Date() }
          });

          if (point?.lubricant?.trackStock) {
            await tx.lubricant.update({
              where: { id: point.lubricantId },
              data: { currentStock: { decrement: qtyVal } }
            });
          }
        }

        const isSuccess = ['EXECUTED', 'EXECUTADA', 'CONFIRMADA', 'CONCLUIDA'].includes((status || existingExecution.status || '').toUpperCase());
        if (isSuccess) {
          try {
            const existingSched = await tx.scheduledTask.findFirst({
              where: { pointId, date: dateToUse, tenantId }
            });
            if (existingSched) {
              await tx.scheduledTask.update({
                where: { id: existingSched.id },
                data: { status: 'EXECUTADA' }
              });
            } else {
              await tx.scheduledTask.create({
                data: { pointId, date: dateToUse, status: 'EXECUTADA', tenantId }
              });
            }
            await tx.lubricationPoint.update({
              where: { id: pointId },
              data: { lastPerformedAt: payload.performedAt ? new Date(payload.performedAt) : new Date() }
            });
          } catch (syncErr) {
            console.error('[ExecutionService] Erro ao sincronizar scheduledTask em execução duplicada:', syncErr);
          }
        }

        console.log(`[ExecutionService] Execução duplicada prevenida para o ponto "${point?.name || pointId}" na data ${dateToUse}. Registro mantido id: ${existingExecution.id}`);
        return existingExecution;
      }

      // Extrair e respeitar unidade e lubrificante real da intervenção
      let resolvedUnit = payload.lubricantUnit || payload.complementUnit || payload.quantityUnit;
      if (!resolvedUnit && payload.quantity) {
        const matchUnit = String(payload.quantity).match(/[a-zA-Z]+/g);
        if (matchUnit && matchUnit.length > 0) {
          resolvedUnit = matchUnit.join('').trim();
        }
      }
      if (!resolvedUnit) {
        resolvedUnit = point?.lubricant?.quantityUnit || point?.quantityUnit || 'g';
      }

      // 1. Log the execution record (with historical price, total price, and manufacturer)
      const execution = await tx.execution.create({
        data: {
          pointId,
          tenantId,
          status,
          failureReason: failureReason || null,
          photoUrl: photoUrl || null,
          technicianName,
          technicianId,
          quantity: String(quantity),
          duration: parseInt(duration || '0', 10),
          temperature: temperature ? parseFloat(temperature) : null,
          wasDeenergized: wasDeenergized !== undefined ? wasDeenergized : null,
          requiresDeenergization: point?.requiresDeenergization || false,
          deenergizationJustification: deenergizationJustification || null,
          pricePerUnit: matchedLubePrice,
          totalPrice: calculatedTotalPrice,
          pointName: point?.name || 'Ponto de Lubrificação',
          equipmentName: point?.equipment?.name || 'Equipamento',
          areaName: point?.equipment?.area?.name || '',
          lubricantName: payload.lubricantName || point?.lubricant?.name || '',
          lubricantUnit: resolvedUnit,
          manufacturer: matchedManufacturer,
          serviceType: matchedServiceType,
          activityType: matchedServiceType,
          performedAt: payload.performedAt ? new Date(payload.performedAt) : new Date()
        }
      });

      // 2. If successfully performed, update the last performed date on the LubricationPoint
      const isSuccessStatus = ['EXECUTED', 'EXECUTADA', 'CONFIRMADA', 'CONCLUIDA'].includes((status || '').toUpperCase());
      if (isSuccessStatus) {
        await tx.lubricationPoint.update({
          where: { id: pointId },
          data: {
            lastPerformedAt: payload.performedAt ? new Date(payload.performedAt) : new Date()
          }
        });

        if (point && point.lubricant) {
          const uName = technicianName || 'Técnico';

          // Decrement stock if trackStock is active
          if (point.lubricant.trackStock) {
            await tx.lubricant.update({
              where: { id: point.lubricantId },
              data: {
                currentStock: {
                  decrement: qtyVal
                }
              }
            });

            await tx.sustainabilityLog.create({
              data: {
                lubricantId: point.lubricantId,
                type: 'STOCK_OUT',
                quantity: qtyVal,
                performedBy: uName,
                notes: `Consumido na execução do ponto: ${point.name}`,
                unitPrice: matchedLubePrice,
                totalPrice: calculatedTotalPrice,
                tenantId
              }
            });
          }

          // Register waste: Troca de óleo sempre resulta na quantidade trocada como resíduo
          const isOilChange = (
            (matchedServiceType && (String(matchedServiceType).toUpperCase().includes('TROCA') || String(matchedServiceType).toUpperCase().includes('SUBSTITUI'))) ||
            (point?.serviceType && (String(point.serviceType).toUpperCase().includes('TROCA') || String(point.serviceType).toUpperCase().includes('SUBSTITUI')))
          );

          let wQty = 0;
          let isManual = false;
          if (wasteQuantity !== undefined && wasteQuantity !== null && parseFloat(wasteQuantity) > 0) {
            wQty = parseFloat(wasteQuantity);
            isManual = true;
          } else if (isOilChange) {
            // Troca de óleo sempre resulta na quantidade trocada como resíduo
            wQty = qtyVal || (point?.quantity ? parseFloat(point.quantity) : 0.0);
          }

          if (wQty > 0 && point?.lubricantId) {
            const wUnitPrice = (wasteUnitPrice !== undefined && wasteUnitPrice !== null && !isNaN(parseFloat(wasteUnitPrice)) && parseFloat(wasteUnitPrice) > 0)
              ? parseFloat(wasteUnitPrice)
              : (point?.lubricant?.wastePricePerLiter !== null && point?.lubricant?.wastePricePerLiter !== undefined
                ? parseFloat(point.lubricant.wastePricePerLiter)
                : 0.0);
            const wTotalPrice = parseFloat((wQty * wUnitPrice).toFixed(2));

            await tx.sustainabilityLog.create({
              data: {
                lubricantId: point.lubricantId,
                type: 'WASTE_GENERATED',
                quantity: wQty,
                performedBy: uName,
                notes: isManual 
                  ? `Resíduo registrado manualmente na troca de óleo do ponto: ${point.name}`
                  : `Resíduo gerado automaticamente na troca de óleo do ponto: ${point.name}`,
                unitPrice: wUnitPrice,
                totalPrice: wTotalPrice,
                tenantId
              }
            });
          }
        }
      }

      // Generate immediate critical notification only if an execution failed / had impediment
      if (status === 'NOT_EXECUTED') {
        try {
          const ptDetails = await tx.lubricationPoint.findFirst({
            where: { id: pointId, tenantId },
            include: { equipment: true }
          });
          const ptName = ptDetails ? ptDetails.name : 'Ponto';
          const eqName = (ptDetails && ptDetails.equipment) ? ptDetails.equipment.name : 'Equipamento';
          const detailsMsg = `Falha/Impedimento na execução do ponto "${ptName}" (${eqName}) reportado por ${technicianName || 'Técnico'}. Motivo: ${failureReason || 'Não informado'}.`;
          
          await tx.notification.create({
            data: {
              tenantId,
              title: '⛔ Falha / Impedimento de Lubrificação',
              message: detailsMsg,
              type: 'ALERTS'
            }
          });
        } catch (err) {
          console.error('Erro ao salvar notificação de falha de execução:', err);
        }
      }

      // Sync physical ScheduledTask record
      try {
        const isSuccess = ['EXECUTED', 'EXECUTADA', 'CONFIRMADA', 'CONCLUIDA'].includes((status || '').toUpperCase());
        const mappedStatus = isSuccess ? 'EXECUTADA' : (status === 'NOT_EXECUTED' || status === 'NAO_EXECUTADA' ? 'NAO_EXECUTADA' : 'PENDENTE');

        const existingSched = await tx.scheduledTask.findFirst({
          where: { pointId, date: dateToUse, tenantId }
        });

        if (existingSched) {
          await tx.scheduledTask.update({
            where: { id: existingSched.id },
            data: { status: mappedStatus }
          });
        } else {
          await tx.scheduledTask.create({
            data: {
              pointId,
              date: dateToUse,
              status: mappedStatus,
              tenantId
            }
          });
        }

        // Sincronizar tarefa específica por taskId se informado
        if (payload.taskId && (!existingSched || existingSched.id !== payload.taskId)) {
          const taskById = await tx.scheduledTask.findFirst({
            where: { id: payload.taskId, tenantId }
          });
          if (taskById) {
            await tx.scheduledTask.update({
              where: { id: taskById.id },
              data: { status: mappedStatus }
            });
          }
        }
      } catch (err) {
        console.error('Erro ao sincronizar ScheduledTask em recordExecution:', err);
      }

      return execution;
    });
  }

  /**
   * Logs a TaskAction (rescheduling/reprogramming or canceling operations)
   */
  async recordTaskAction(payload) {
    const {
      pointId,
      actionType,
      reasonCategory,
      customReason,
      originalDueDate,
      newDueDate,
      technicianName,
      tenantId
    } = payload;

    return await prisma.$transaction(async (tx) => {
      // Deduplication check: verify if identical TaskAction already exists
      const existingAction = await tx.taskAction.findFirst({
        where: {
          pointId,
          tenantId,
          date: String(originalDueDate),
          action: actionType
        },
        orderBy: { performedAt: 'desc' }
      });

      if (existingAction) {
        try {
          const dateToUse = String(originalDueDate);
          const targetDate = newDueDate ? String(newDueDate) : null;
          const mappedStatus = actionType === 'CANCEL' ? 'CANCELADA' : 'REPROGRAMADA';
          const existingSched = await tx.scheduledTask.findFirst({
            where: { pointId, date: dateToUse, tenantId }
          });
          if (existingSched) {
            await tx.scheduledTask.update({
              where: { id: existingSched.id },
              data: { status: mappedStatus, reprogrammedTo: targetDate }
            });
          }
        } catch (syncErr) {
          console.error('[recordTaskAction] Erro sync duplicado:', syncErr);
        }
        console.log(`[ExecutionService] Ação de atraso duplicada prevenida para o ponto "${pointId}" na data ${originalDueDate}.`);
        return existingAction;
      }

      // 1. Create the TaskAction record (using valid schema fields)
      const action = await tx.taskAction.create({
        data: {
          pointId,
          date: String(originalDueDate),
          action: actionType,
          reason: `${reasonCategory || ''} - ${customReason || ''}`,
          reprogrammedToDate: newDueDate ? String(newDueDate) : null,
          userName: technicianName || 'Técnico',
          tenantId,
          performedAt: new Date()
        }
      });

      // 2. Sync physical ScheduledTask record
      try {
        const dateToUse = String(originalDueDate);
        const targetDate = newDueDate ? String(newDueDate) : null;
        const isSameDate = dateToUse === targetDate;

        if (!isSameDate && dateToUse) {
          const existingSched = await tx.scheduledTask.findFirst({
            where: { pointId, date: dateToUse, tenantId }
          });

          const mappedStatus = actionType === 'CANCEL' ? 'CANCELADA' : 'REPROGRAMADA';

          if (existingSched) {
            await tx.scheduledTask.update({
              where: { id: existingSched.id },
              data: { 
                status: mappedStatus,
                reprogrammedTo: targetDate
              }
            });
          } else {
            await tx.scheduledTask.create({
              data: {
                pointId,
                date: dateToUse,
                status: mappedStatus,
                reprogrammedTo: targetDate,
                tenantId
              }
            });
          }
        }

        // Create or ensure PENDENTE for targetDate (extra maintenance or reprogrammed date)
        if (actionType === 'REPROGRAM' && targetDate) {
          const targetSched = await tx.scheduledTask.findFirst({
            where: { pointId, date: targetDate }
          });
          if (targetSched) {
            await tx.scheduledTask.update({
              where: { id: targetSched.id },
              data: { status: 'PENDENTE', reprogrammedTo: null }
            });
          } else {
            await tx.scheduledTask.create({
              data: {
                pointId,
                date: targetDate,
                status: 'PENDENTE',
                tenantId
              }
            });
          }
        }
      } catch (err) {
        console.error('Erro ao sincronizar ScheduledTask em recordTaskAction:', err);
      }

      // Task action is recorded and will be summarized in the daily shift-end summary cron
      return action;
    });
  }

  async getTaskActions(tenantId, date, startDate, endDate) {
    const where = { tenantId };
    if (date) {
      where.date = date;
    } else if (startDate && endDate) {
      where.date = {
        gte: startDate,
        lte: endDate
      };
    }
    return await prisma.taskAction.findMany({
      where,
      orderBy: { performedAt: 'desc' }
    });
  }

  async getScheduledTasks(tenantId, { startDate, endDate } = {}) {
    let effectiveStartDate = startDate;
    let effectiveEndDate = endDate;

    // Safety fallback: if no dates provided, avoid downloading entire historical database
    if (!effectiveStartDate && !effectiveEndDate) {
      const now = new Date();
      const past = new Date(now);
      past.setDate(past.getDate() - 30);
      const future = new Date(now);
      future.setDate(future.getDate() + 60);
      effectiveStartDate = formatBahiaDate(past);
      effectiveEndDate = formatBahiaDate(future);
      console.warn(`[ExecutionService] getScheduledTasks called without date boundaries for tenant ${tenantId}. Defaulting to safety window [${effectiveStartDate} to ${effectiveEndDate}].`);
    }

    const where = { 
      tenantId,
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
    };
    if (effectiveStartDate && effectiveEndDate) {
      where.date = {
        gte: effectiveStartDate,
        lte: effectiveEndDate
      };
    } else if (effectiveStartDate) {
      where.date = {
        gte: effectiveStartDate
      };
    } else if (effectiveEndDate) {
      where.date = {
        lte: effectiveEndDate
      };
    }
    const tasks = await prisma.scheduledTask.findMany({
      where,
      include: {
        point: {
          include: {
            lubricant: true,
            equipment: {
              include: {
                area: true
              }
            }
          }
        }
      },
      orderBy: { date: 'asc' }
    });

    return await filterHolidaysAndNonOperatingDays(tasks, tenantId);
  }

  async createScheduledTask(payload) {
    const { pointId, date, status = 'PENDENTE', tenantId } = payload;
    const existing = await prisma.scheduledTask.findFirst({
      where: { pointId, date, tenantId }
    });
    if (existing) {
      return await prisma.scheduledTask.update({
        where: { id: existing.id },
        data: { status, reprogrammedTo: null }
      });
    } else {
      return await prisma.scheduledTask.create({
        data: {
          pointId,
          date,
          status,
          tenantId
        }
      });
    }
  }

  /**
   * Retrieves overall historical logs.
   */
  async getExecutionLogs(tenantId, limit = 50, startDate, endDate) {
    const where = { tenantId };
    if (startDate && endDate) {
      where.performedAt = {
        gte: new Date(startDate + "T00:00:00.000-03:00"),
        lte: new Date(endDate + "T23:59:59.999-03:00")
      };
    }

    const rows = await prisma.execution.findMany({
      where,
      include: {
        point: {
          include: {
            lubricant: true,
            equipment: {
              include: {
                area: true
              }
            }
          }
        }
      },
      orderBy: {
        performedAt: 'desc'
      },
      take: parseInt(limit, 10)
    });

    return rows.map(r => ({
      id: r.id,
      status: r.status,
      performedAt: r.performedAt,
      technicianName: r.technicianName,
      technicianId: r.technicianId,
      pointId: r.pointId,
      pointName: r.pointName || r.point?.name || 'Ponto de Lubrificação',
      equipmentName: r.equipmentName || r.point?.equipment?.name || 'Equipamento',
      areaName: r.areaName || r.point?.equipment?.area?.name || '',
      lubricantName: r.lubricantName || r.point?.lubricant?.name || '',
      lubricantUnit: r.lubricantUnit || r.point?.lubricant?.quantityUnit || 'g',
      lubricantId: r.point?.lubricantId || r.point?.lubricant?.id || '',
      pricePerUnit: r.pricePerUnit,
      unitPrice: r.pricePerUnit,
      manufacturer: r.manufacturer || r.point?.lubricant?.manufacturer || '',
      totalPrice: r.totalPrice,
      photoUrl: r.photoUrl,
      quantity: r.quantity,
      duration: r.duration,
      temperature: r.temperature,
      wasDeenergized: r.wasDeenergized,
      requiresDeenergization: r.requiresDeenergization || r.point?.requiresDeenergization || false,
      deenergizationJustification: r.deenergizationJustification,
      failureReason: r.failureReason,
      workOrderId: r.workOrderId,
      remarks: r.deenergizationJustification || '',
      createdAt: r.createdAt
    }));
  }

  /**
   * Retrieves lightweight historical logs for fast loading of dashboards and calendars.
   */
  async getExecutionLogsLight(tenantId, limit = 5000, startDate, endDate, pointId) {
    const where = { tenantId };
    if (pointId) {
      where.pointId = pointId;
    }
    if (startDate && endDate) {
      where.performedAt = {
        gte: new Date(startDate + "T00:00:00.000-03:00"),
        lte: new Date(endDate + "T23:59:59.999-03:00")
      };
    }

    return await prisma.execution.findMany({
      where,
      select: {
        id: true,
        pointId: true,
        status: true,
        performedAt: true,
        technicianName: true,
        technicianId: true,
        pointName: true,
        equipmentName: true,
        areaName: true,
        lubricantName: true,
        lubricantUnit: true,
        quantity: true,
        photoUrl: true,
        failureReason: true,
        workOrderId: true,
        temperature: true,
        wasDeenergized: true,
        requiresDeenergization: true,
        deenergizationJustification: true,
        pricePerUnit: true,
        manufacturer: true,
        totalPrice: true,
        serviceType: true,
        activityType: true,
        createdAt: true
      },
      orderBy: {
        performedAt: 'desc'
      },
      take: parseInt(limit, 10)
    });
  }

  /**
   * Fast IoT Query using Prisma ORM for maximized speed and execution logs.
   */
  async queryIoTTelemetry(pointId, tenantId) {
    return await prisma.execution.findMany({
      where: {
        pointId: pointId,
        tenantId
      },
      select: {
        id: true,
        status: true,
        performedAt: true,
        technicianName: true,
        temperature: true
      },
      orderBy: {
        performedAt: 'desc'
      },
      take: 10
    });
  }

  /**
   * Return high performance dashboard metrics and indicators computed on the backend.
   */
  async getDashboardMetrics(tenantId) {
    const now = new Date();
    
    // Pre-fetch tenant with holidays once for the whole dashboard calculation
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      include: { holidays: true }
    });
    
    // 1. Total monitored assets & total points (filtering isDeleted: false, isActive: true)
    const [totalEquipments, totalPoints, pointsList] = await Promise.all([
      prisma.equipment.count({
        where: {
          tenantId,
          isDeleted: false,
          isActive: true,
          area: {
            isDeleted: false,
            isActive: true
          }
        }
      }),
      prisma.lubricationPoint.count({
        where: {
          tenantId,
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
      }),
      // 2. Fetch active lubrication points list
      prisma.lubricationPoint.findMany({
        where: {
          tenantId,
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
        select: { 
          id: true, 
          frequencyDays: true, 
          lastPerformedAt: true, 
          operationState: true,
          startDate: true,
          createdAt: true
        }
      })
    ]);
    
    // 3. Pending points count (where operationState !== 'PARADO' AND (lastPerformedAt is null OR exceeded the frequency limit))
    const pendingPointsCount = pointsList.filter(p => {
      if (!p.lastPerformedAt) return true;
      const diffMs = now.getTime() - new Date(p.lastPerformedAt).getTime();
      const diffDays = diffMs / (1000 * 60 * 60 * 24);
      return diffDays >= p.frequencyDays;
    }).length;
    
    const todayBahiaStr = formatBahiaDate(now);
    const parts = todayBahiaStr.split('-');
    const bYear = parseInt(parts[0], 10);
    const bMonth = parseInt(parts[1], 10) - 1;
    const bDay = parseInt(parts[2], 10);
    
    // Calculate actual Adherence (Executed vs Non-Executed) for the weekly period (last 7 days)
    const sevenDaysAgo = new Date(bYear, bMonth, bDay, 12, 0, 0, 0);
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    const sevenDaysAgoStr = formatBahiaDate(sevenDaysAgo);
    
    // Prev adherence from 14 days ago to 7 days ago
    const prev14Days = new Date(bYear, bMonth, bDay, 12, 0, 0, 0);
    prev14Days.setDate(prev14Days.getDate() - 14);
    const prev14DaysStr = formatBahiaDate(prev14Days);
    const prev14DaysDate = new Date(`${prev14DaysStr}T00:00:00`);
    
    // Fetch executions, task actions, alerts and physical tasks in parallel - ONLY for the 14-day window!
    const [allExecutions, allTaskActions, latestAlerts, physicalTasks7DaysRaw, physicalTasksPrev7DaysRaw] = await Promise.all([
      prisma.execution.findMany({
        where: { 
          tenantId,
          performedAt: {
            gte: prev14DaysDate
          }
        },
        select: { pointId: true, status: true, performedAt: true }
      }),
      prisma.taskAction.findMany({
        where: { 
          tenantId,
          date: {
            gte: prev14DaysStr
          }
        },
        select: { pointId: true, action: true, date: true }
      }),
      prisma.equipmentAlert.findMany({
        where: { tenantId },
        orderBy: { triggeredAt: 'desc' },
        take: 3
      }),
      prisma.scheduledTask.findMany({
        where: {
          tenantId,
          date: {
            gte: sevenDaysAgoStr,
            lte: todayBahiaStr
          },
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
      }),
      prisma.scheduledTask.findMany({
        where: {
          tenantId,
          date: {
            gte: prev14DaysStr,
            lt: sevenDaysAgoStr
          },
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
      })
    ]);
    
    // Build O(1) hash maps for high-speed lookups
    const execsMap = new Map();
    for (const exec of allExecutions) {
      if (exec.performedAt) {
        const execDateStr = formatBahiaDate(exec.performedAt);
        execsMap.set(`${exec.pointId}_${execDateStr}`, exec);
      }
    }
    
    const actionsMap = new Map();
    for (const act of allTaskActions) {
      if (act.date) {
        actionsMap.set(`${act.pointId}_${act.date}`, act);
      }
    }
    
    const physicalTasks7Days = await filterHolidaysAndNonOperatingDays(physicalTasks7DaysRaw, tenantId, tenant);
    const physicalTasksPrev7Days = await filterHolidaysAndNonOperatingDays(physicalTasksPrev7DaysRaw, tenantId, tenant);
    
    const physicalTasks7DaysMap = new Map();
    for (const task of physicalTasks7Days) {
      physicalTasks7DaysMap.set(`${task.pointId}_${task.date}`, task);
    }
    
    const hasPhysicalTasks7 = physicalTasks7Days.length > 0;
    let programadas7 = 0;
    let executadas7 = 0;
    
    const activePointsList = pointsList;
    
    if (hasPhysicalTasks7) {
      programadas7 = physicalTasks7Days.length;
      executadas7 = physicalTasks7Days.filter(t => t.status === 'EXECUTADA' || t.status === 'EXECUTED').length;
    } else {
      // Math fallback for the last 7 days
      const sevenDays = [];
      for (let i = 6; i >= 0; i--) {
        const d = new Date(bYear, bMonth, bDay, 12, 0, 0, 0);
        d.setDate(d.getDate() - i);
        sevenDays.push(formatBahiaDate(d));
      }
      
      activePointsList.forEach(point => {
        const startBaseStr = point.startDate || '2024-01-01';
        const startBase = startBaseStr.includes('T') ? new Date(startBaseStr) : new Date(startBaseStr + 'T12:00:00');
        startBase.setHours(12, 0, 0, 0);
        
        sevenDays.forEach(dStr => {
          const parts = dStr.split('-');
          const targetDay = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10), 12, 0, 0, 0);
          
          const diffMs = targetDay.getTime() - startBase.getTime();
          const diffDays = Math.round(diffMs / 86400000);
          
          if (diffDays >= 0) {
            const freq = point.frequencyDays || 30;
            if (diffDays % freq === 0) {
              programadas7++;
              
              const exec = execsMap.get(`${point.id}_${dStr}`);
              if (exec && (exec.status === 'EXECUTED' || exec.status === 'EXECUTADA')) {
                executadas7++;
              }
            }
          }
        });
      });
    }
    
    const currentAdherence = programadas7 > 0 
      ? Math.round((executadas7 / programadas7) * 100) 
      : 100;
    
    const hasPhysicalPrev = physicalTasksPrev7Days.length > 0;
    let programadasPrev = 0;
    let executadasPrev = 0;
    
    if (hasPhysicalPrev) {
      programadasPrev = physicalTasksPrev7Days.length;
      executadasPrev = physicalTasksPrev7Days.filter(t => t.status === 'EXECUTADA' || t.status === 'EXECUTED').length;
    } else {
      const prevSevenDays = [];
      for (let i = 13; i > 6; i--) {
        const d = new Date(bYear, bMonth, bDay, 12, 0, 0, 0);
        d.setDate(d.getDate() - i);
        prevSevenDays.push(formatBahiaDate(d));
      }
      
      activePointsList.forEach(point => {
        const startBaseStr = point.startDate || '2024-01-01';
        const startBase = startBaseStr.includes('T') ? new Date(startBaseStr) : new Date(startBaseStr + 'T12:00:00');
        startBase.setHours(12, 0, 0, 0);
        
        prevSevenDays.forEach(dStr => {
          const parts = dStr.split('-');
          const targetDay = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10), 12, 0, 0, 0);
          
          const diffMs = targetDay.getTime() - startBase.getTime();
          const diffDays = Math.round(diffMs / 86400000);
          
          if (diffDays >= 0) {
            const freq = point.frequencyDays || 30;
            if (diffDays % freq === 0) {
              programadasPrev++;
              
              const exec = execsMap.get(`${point.id}_${dStr}`);
              if (exec && (exec.status === 'EXECUTED' || exec.status === 'EXECUTADA')) {
                executadasPrev++;
              }
            }
          }
        });
      });
    }
    
    const prevAdherence = programadasPrev > 0
      ? Math.round((executadasPrev / programadasPrev) * 100)
      : 100;
    
    const percentageComparison = currentAdherence - prevAdherence;
    
    // Light points status summary
    const activePoints = activePointsList.length;
    const stoppedPoints = pointsList.filter(p => p.operationState === 'PARADO').length;
    
    // 6. Adherence by day for the last 7 days based on physical ScheduledTask + dynamic fallback
    const adherenceByDay = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(bYear, bMonth, bDay, 12, 0, 0, 0);
      d.setDate(d.getDate() - i);
      
      const dStr = formatBahiaDate(d);
      
      let plannedToday = 0;
      let executedToday = 0;
      let reprogrammedToday = 0;
      let canceledToday = 0;
      
      // 1. Calculate how many active points are scheduled on this day (physical or math fallback)
      for (const p of activePointsList) {
        const physicalTask = physicalTasks7DaysMap.get(`${p.id}_${dStr}`);
        
        if (physicalTask) {
          plannedToday++;
          if (physicalTask.status === 'EXECUTADA' || physicalTask.status === 'EXECUTED') {
            executedToday++;
          } else if (physicalTask.status === 'REPROGRAMADA' || physicalTask.status === 'REPROGRAMMED') {
            reprogrammedToday++;
          } else if (physicalTask.status === 'CANCELADA' || physicalTask.status === 'CANCELED') {
            canceledToday++;
          }
        } else {
          // Math fallback
          const startBaseStr = p.startDate || '2024-01-01';
          const startBase = startBaseStr.includes('T') ? new Date(startBaseStr) : new Date(startBaseStr + 'T12:00:00');
          startBase.setHours(12, 0, 0, 0);
          
          const targetDay = new Date(d);
          targetDay.setHours(12, 0, 0, 0);
          
          const diffMs = targetDay.getTime() - startBase.getTime();
          const diffDays = Math.round(diffMs / 86400000);
          
          if (diffDays >= 0) {
            const freq = p.frequencyDays || 30;
            if (diffDays % freq === 0) {
              plannedToday++;
              
              // Check if we have an execution on this day via O(1) Map
              const exec = execsMap.get(`${p.id}_${dStr}`);
              if (exec && (exec.status === 'EXECUTED' || exec.status === 'EXECUTADA')) {
                executedToday++;
              } else {
                // Check if we had a task action via O(1) Map
                const act = actionsMap.get(`${p.id}_${dStr}`);
                if (act) {
                  if (act.action === 'CANCEL') {
                    canceledToday++;
                  } else if (act.action === 'REPROGRAM') {
                    reprogrammedToday++;
                  }
                }
              }
            }
          }
        }
      }
      
      // If no physical tasks recorded for this day, check fallback executions and actions
      const hasPhysicalTasksForDay = physicalTasks7Days.some(t => t.date === dStr);
      if (!hasPhysicalTasksForDay) {
        allExecutions.forEach(exec => {
          const execDateStr = formatBahiaDate(exec.performedAt);
          if (execDateStr === dStr && (exec.status === 'EXECUTED' || exec.status === 'EXECUTADA')) {
            executedToday++;
          }
        });
        
        allTaskActions.forEach(act => {
          if (act.date === dStr) {
            if (act.action === 'CANCEL') {
              canceledToday++;
            } else if (act.action === 'REPROGRAM') {
              reprogrammedToday++;
            }
          }
        });
      }
      
      const adherence = plannedToday > 0 ? Math.round((executedToday / plannedToday) * 100) : 100;
      adherenceByDay.push({
        date: dStr,
        adherence,
        total: plannedToday,
        executed: executedToday,
        reprogrammed: reprogrammedToday,
        canceled: canceledToday
      });
    }
    
    return {
      totalEquipments,
      totalPoints,
      pendingPoints: pendingPointsCount,
      adherenceVal: currentAdherence,
      percentageComparison,
      latestAlerts,
      pointsStatusSummary: {
        active: activePoints,
        stopped: stoppedPoints
      },
      adherenceByDay
    };
  }

  /**
   * Fast paginated query with on-demand database filters for high density execution reports.
   */
  async getHistoryPaginated(tenantId, {
    page = 1,
    limit = 25,
    startDate,
    endDate,
    status,
    equipmentSearch,
    technicianSearch,
    pointSearch,
    areaIds
  }) {
    const pageNum = parseInt(page, 10) || 1;
    const limitNum = parseInt(limit, 10) || 25;
    const skip = (pageNum - 1) * limitNum;

    const where = { tenantId };

    if (startDate && endDate) {
      where.performedAt = {
        gte: new Date(startDate + "T00:00:00.000-03:00"),
        lte: new Date(endDate + "T23:59:59.999-03:00")
      };
    }

    if (status && status !== 'all') {
      where.status = status;
    }

    if (technicianSearch) {
      where.technicianName = { contains: technicianSearch, mode: 'insensitive' };
    }

    // Filter inner relations securely
    if (equipmentSearch || pointSearch || areaIds) {
      const AND = [];

      if (pointSearch) {
        AND.push({
          point: {
            name: { contains: pointSearch, mode: 'insensitive' }
          }
        });
      }

      if (equipmentSearch) {
        AND.push({
          point: {
            equipment: {
              name: { contains: equipmentSearch, mode: 'insensitive' }
            }
          }
        });
      }

      if (areaIds) {
        let parsedAreaIds = [];
        try {
          parsedAreaIds = Array.isArray(areaIds) ? areaIds : JSON.parse(areaIds);
        } catch (e) {
          parsedAreaIds = [areaIds];
        }

        if (parsedAreaIds.length > 0) {
          AND.push({
            point: {
              equipment: {
                areaId: { in: parsedAreaIds }
              }
            }
          });
        }
      }

      if (AND.length > 0) {
        where.AND = AND;
      }
    }

    const [totalCount, rows] = await Promise.all([
      prisma.execution.count({ where }),
      prisma.execution.findMany({
        where,
        orderBy: { performedAt: 'desc' },
        skip,
        take: limitNum,
        include: {
          point: {
            include: {
              lubricant: true,
              equipment: {
                include: {
                  area: true
                }
              }
            }
          }
        }
      })
    ]);

    const logs = rows.map(r => ({
      id: r.id,
      status: r.status,
      performedAt: r.performedAt,
      technicianName: r.technicianName,
      technicianId: r.technicianId,
      pointId: r.pointId,
      pointName: r.pointName || r.point?.name || 'Ponto de Lubrificação',
      equipmentId: r.point?.equipmentId || r.point?.equipment?.id || null,
      equipmentName: r.equipmentName || r.point?.equipment?.name || 'Equipamento',
      areaId: r.point?.equipment?.areaId || r.point?.equipment?.area?.id || null,
      areaName: r.areaName || r.point?.equipment?.area?.name || '',
      equipment: r.point?.equipment ? {
        id: r.point.equipment.id,
        name: r.point.equipment.name,
        tag: r.point.equipment.tag || null,
        parentId: r.point.equipment.parentId || null,
        areaId: r.point.equipment.areaId || null
      } : null,
      point: r.point ? {
        id: r.point.id,
        name: r.point.name,
        equipmentId: r.point.equipmentId
      } : null,
      lubricantName: r.lubricantName || r.point?.lubricant?.name || '',
      lubricantUnit: r.lubricantUnit || r.point?.lubricant?.quantityUnit || 'g',
      lubricantId: r.point?.lubricantId || r.point?.lubricant?.id || '',
      pricePerUnit: r.pricePerUnit,
      unitPrice: r.pricePerUnit,
      manufacturer: r.manufacturer || r.point?.lubricant?.manufacturer || '',
      totalPrice: r.totalPrice,
      photoUrl: r.photoUrl,
      quantity: r.quantity,
      duration: r.duration,
      temperature: r.temperature,
      wasDeenergized: r.wasDeenergized,
      requiresDeenergization: r.requiresDeenergization || r.point?.requiresDeenergization || false,
      deenergizationJustification: r.deenergizationJustification,
      failureReason: r.failureReason,
      workOrderId: r.workOrderId,
      remarks: r.deenergizationJustification || ''
    }));

    return {
      totalCount,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(totalCount / limitNum),
      logs
    };
  }

  async getDelayedTasksPaginated(tenantId, { page = 1, limit = 8, search = "", areaId = "" }) {
    const pageNum = parseInt(page, 10) || 1;
    const limitNum = parseInt(limit, 10) || 8;

    const formatBahiaDate = (dateObj) => {
      if (!dateObj) return '';
      const d = (dateObj instanceof Date) ? dateObj : new Date(dateObj);
      if (isNaN(d.getTime())) return '';
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Bahia',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(d);
    };

    const todayBahiaStr = formatBahiaDate(new Date());

    const whereClause = {
      tenantId,
      date: {
        lt: todayBahiaStr
      },
      status: {
        notIn: [
          'EXECUTADA', 'EXECUTED', 'CONCLUIDA', 'CONFIRMADA', 'FINALIZADA', 'DONE',
          'CANCELADA', 'CANCELED', 'CANCELLED',
          'REPROGRAMADA', 'REPROGRAMMED'
        ]
      },
      point: {
        isDeleted: false,
        isActive: true,
        equipment: {
          isDeleted: false,
          isActive: true,
          ...(areaId && areaId !== 'ALL' ? { areaId } : {}),
          area: {
            isDeleted: false,
            isActive: true,
            ...(areaId && areaId !== 'ALL' ? { id: areaId } : {})
          }
        }
      }
    };

    const tasksRaw = await prisma.scheduledTask.findMany({
      where: whereClause,
      include: {
        point: {
          include: {
            lubricant: true,
            equipment: {
              include: {
                area: true
              }
            }
          }
        }
      }
    });

    // Cross-check with executions and task actions to ensure already executed/confirmed tasks are never shown
    const pointIds = Array.from(new Set(tasksRaw.map(t => t.pointId).filter(Boolean)));
    const [executions, taskActions] = await Promise.all([
      pointIds.length > 0 ? prisma.execution.findMany({
        where: {
          tenantId,
          pointId: { in: pointIds },
          status: { in: ['EXECUTED', 'EXECUTADA', 'CONFIRMADA', 'CONCLUIDA'] }
        },
        select: { pointId: true, performedAt: true }
      }) : [],
      pointIds.length > 0 ? prisma.taskAction.findMany({
        where: {
          tenantId,
          pointId: { in: pointIds },
          action: { in: ['CANCEL', 'CANCELADA', 'REPROGRAM', 'REPROGRAMADA'] }
        },
        select: { pointId: true, date: true, action: true }
      }) : []
    ]);

    const execDatesByPoint = new Map();
    for (const ex of executions) {
      const dStr = formatBahiaDate(ex.performedAt);
      if (dStr) {
        if (!execDatesByPoint.has(ex.pointId)) {
          execDatesByPoint.set(ex.pointId, new Set());
        }
        execDatesByPoint.get(ex.pointId).add(dStr);
      }
    }

    const actionsByPointDate = new Set();
    for (const ta of taskActions) {
      actionsByPointDate.add(`${ta.pointId}_${ta.date}`);
    }

    const genuinelyOverdueTasks = [];
    const tasksToHealInDb = [];

    for (const task of tasksRaw) {
      const taskStatusUpper = (task.status || '').toUpperCase();
      if (['EXECUTADA', 'EXECUTED', 'CONCLUIDA', 'CONFIRMADA', 'FINALIZADA', 'DONE', 'CANCELADA', 'CANCELED', 'CANCELLED', 'REPROGRAMADA', 'REPROGRAMMED'].includes(taskStatusUpper)) {
        continue;
      }

      if (actionsByPointDate.has(`${task.pointId}_${task.date}`)) {
        tasksToHealInDb.push({ id: task.id, status: 'CANCELADA' });
        continue;
      }

      let alreadyExecuted = false;
      if (task.point?.lastPerformedAt) {
        const lastPerfDateStr = formatBahiaDate(task.point.lastPerformedAt);
        if (lastPerfDateStr && lastPerfDateStr === task.date) {
          alreadyExecuted = true;
        }
      }

      if (!alreadyExecuted && execDatesByPoint.has(task.pointId)) {
        const datesSet = execDatesByPoint.get(task.pointId);
        if (datesSet.has(task.date)) {
          alreadyExecuted = true;
        }
      }

      if (alreadyExecuted) {
        tasksToHealInDb.push({ id: task.id, status: 'EXECUTADA' });
        continue;
      }

      genuinelyOverdueTasks.push(task);
    }

    // Auto-heal DB status asynchronously
    if (tasksToHealInDb.length > 0) {
      Promise.all(tasksToHealInDb.map(item =>
        prisma.scheduledTask.update({
          where: { id: item.id },
          data: { status: item.status }
        }).catch(err => console.warn('[DelayedTasks] Auto-heal error:', err.message))
      )).catch(() => {});
    }

    // Apply operating days & holidays filters
    const tasks = await filterHolidaysAndNonOperatingDays(genuinelyOverdueTasks, tenantId);

    // Apply search filter
    let filtered = tasks;
    if (search) {
      const query = search.trim().toLowerCase();
      filtered = tasks.filter(task => {
        const pointName = task.point?.name || '';
        const equipName = task.point?.equipment?.name || '';
        const areaName = task.point?.equipment?.area?.name || '';
        const lubeName = task.point?.lubricant?.name || '';
        const date = task.date || '';
        return (
          pointName.toLowerCase().includes(query) ||
          equipName.toLowerCase().includes(query) ||
          areaName.toLowerCase().includes(query) ||
          lubeName.toLowerCase().includes(query) ||
          date.includes(query)
        );
      });
    }

    // Sort by date ascending (oldest first)
    filtered.sort((a, b) => a.date.localeCompare(b.date));

    const totalItems = filtered.length;
    const totalPages = Math.ceil(totalItems / limitNum) || 1;
    const startIndex = (pageNum - 1) * limitNum;
    const paginatedTasks = filtered.slice(startIndex, startIndex + limitNum);

    const mappedTasks = paginatedTasks.map((task) => {
      const parts = todayBahiaStr.split('-');
      const targetParts = task.date.split('-');
      
      const todayDate = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10), 12, 0, 0);
      const taskDate = new Date(parseInt(targetParts[0], 10), parseInt(targetParts[1], 10) - 1, parseInt(targetParts[2], 10), 12, 0, 0);
      const daysOverdue = Math.max(0, Math.floor((todayDate.getTime() - taskDate.getTime()) / (1000 * 60 * 60 * 24)));

      return {
        id: `${task.pointId}_${task.date}`,
        pointId: task.pointId,
        date: task.date,
        status: 'overdue',
        point: {
          id: task.point.id,
          name: task.point.name,
          equipmentId: task.point.equipmentId,
          lubricantId: task.point.lubricantId,
          quantity: task.point.quantity,
          quantityUnit: task.point.quantityUnit,
          frequencyDays: task.point.frequencyDays,
          serviceType: task.point.serviceType,
          numPoints: task.point.numPoints,
          duration: task.point.duration,
          pointType: task.point.pointType,
          startDate: task.point.startDate,
          tempNormal: task.point.tempNormal,
          tempLimit: task.point.tempLimit,
          requiresDeenergization: task.point.requiresDeenergization,
          operationState: task.point.operationState,
          lubricationMethod: task.point.lubricationMethod,
          lastPerformedAt: task.point.lastPerformedAt,
          equipment: task.point.equipment ? {
            id: task.point.equipment.id,
            name: task.point.equipment.name,
            tag: task.point.equipment.tag || null,
            parentId: task.point.equipment.parentId || null,
            areaId: task.point.equipment.areaId || null
          } : null,
          lubricantName: task.point.lubricant?.name || '',
          lubricant: task.point.lubricant ? {
            id: task.point.lubricant.id,
            name: task.point.lubricant.name,
            type: task.point.lubricant.type,
            manufacturer: task.point.lubricant.manufacturer,
            quantityUnit: task.point.lubricant.quantityUnit
          } : null
        },
        equipmentName: task.point.equipment ? task.point.equipment.name : 'Equipamento não especificado',
        areaName: (task.point.equipment && task.point.equipment.area) ? task.point.equipment.area.name : 'Área não mapeada',
        daysOverdue
      };
    });

    return {
      data: mappedTasks,
      totalItems,
      totalPages,
      currentPage: pageNum,
      limit: limitNum
    };
  }
}

module.exports = new ExecutionService();
