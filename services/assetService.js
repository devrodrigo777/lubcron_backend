const { prisma } = require('../config/db');

function normalizeDosageForBackend(rawQty, rawUnit) {
  let qty = 0;
  if (typeof rawQty === 'number') {
    qty = rawQty;
  } else if (rawQty !== null && rawQty !== undefined && rawQty !== '') {
    const parsed = parseFloat(String(rawQty).replace(',', '.'));
    qty = isNaN(parsed) ? 0 : parsed;
  }

  const u = (rawUnit || '').trim().toLowerCase();

  if (u === 'l' || u === 'litro' || u === 'litros') {
    return { quantity: Math.round(qty * 1000 * 1000) / 1000, quantityUnit: 'ml' };
  }
  if (u === 'ml' || u === 'mililitro' || u === 'mililitros') {
    return { quantity: qty, quantityUnit: 'ml' };
  }
  if (u === 'kg' || u === 'quilograma' || u === 'quilogramas') {
    return { quantity: Math.round(qty * 1000 * 1000) / 1000, quantityUnit: 'g' };
  }
  if (u === 't' || u === 'ton' || u === 'tonelada' || u === 'toneladas') {
    return { quantity: Math.round(qty * 1000000 * 1000) / 1000, quantityUnit: 'g' };
  }
  if (u === 'g' || u === 'grama' || u === 'gramas') {
    return { quantity: qty, quantityUnit: 'g' };
  }

  return { quantity: qty, quantityUnit: u || 'g' };
}

class AssetService {
  /**
   * Safe area creation inside tenant.
   */
  async createArea(tenantId, name, skipNotification = false) {
    const area = await prisma.area.create({
      data: {
        name,
        tenantId
      }
    });

    if (!skipNotification) {
      // Simple notification dispatch
      await prisma.notification.create({
        data: {
          tenantId,
          title: 'Nova Área Operacional',
          message: `A área operacional "${name}" foi adicionada com sucesso à hierarquia de ativos.`,
          type: 'ASSETS'
        }
      }).catch(err => console.error('Erro ao gerar notificação de área:', err));
    }

    return area;
  }

  /**
   * Safe equipment creation, supporting nested sub-equipment of arbitrary depth.
   */
  async createEquipment(parentOrAreaId, name, tag, skipNotification = false, tenantId = null) {
    let parentEquipment = null;
    if (parentOrAreaId) {
      parentEquipment = await prisma.equipment.findUnique({
        where: { id: parentOrAreaId, tenantId }
      });
    }

    let createdEq;
    if (parentEquipment) {
      // It is a nested sub-equipment. Inherit areaId and tenantId from the parent
      createdEq = await prisma.equipment.create({
        data: {
          name,
          tag,
          parentId: parentEquipment.id,
          areaId: parentEquipment.areaId,
          tenantId: parentEquipment.tenantId
        }
      });
    } else {
      // Otherwise, assume it is a top-level equipment under an Area
      const area = await prisma.area.findUnique({
        where: { id: parentOrAreaId, tenantId }
      });
      
      if (!area) {
        throw new Error(`O ID pai fornecido (${parentOrAreaId}) não corresponde a nenhuma Área ou Equipamento existente.`);
      }

      createdEq = await prisma.equipment.create({
        data: {
          name,
          tag,
          parentId: null,
          areaId: area.id,
          tenantId: area.tenantId
        }
      });
    }

    if (!skipNotification) {
      // Simple notification dispatch
      await prisma.notification.create({
        data: {
          tenantId: createdEq.tenantId,
          title: 'Novo Ativo Cadastrado',
          message: `O equipamento "${name}" ${tag ? `(TAG: ${tag})` : ''} foi registrado na árvore de ativos.`,
          type: 'ASSETS'
        }
      }).catch(err => console.error('Erro ao gerar notificação de equipamento:', err));
    }

    return createdEq;
  }

  /**
   * Comprehensive creation of Lubrication points with auto-creation of missing lubricants.
   */
  async createLubricationPoint(equipmentId, pointData, skipNotification = false) {
    const equipment = await prisma.equipment.findUnique({
      where: { id: equipmentId }
    });

    if (!equipment) {
      throw new Error(`O equipamento com ID ${equipmentId} não foi encontrado.`);
    }

    let resolvedLubeId = pointData.lubricantId || 'Nenhum';

    // Check if the lubricant is a valid pre-existing lubricant UUID or match by name
    const existingLube = await prisma.lubricant.findFirst({
      where: {
        OR: [
          { id: resolvedLubeId },
          { name: resolvedLubeId, tenantId: equipment.tenantId }
        ]
      }
    });

    if (!existingLube) {
      // Create modern on-the-fly lubricant record for this company tenant
      const newLube = await prisma.lubricant.create({
        data: {
          name: resolvedLubeId,
          type: 'GREASE',
          manufacturer: 'Sistema',
          tenantId: equipment.tenantId
        }
      });
      resolvedLubeId = newLube.id;
    } else {
      resolvedLubeId = existingLube.id;
    }

    const tNormal = pointData.tempNormal !== undefined && pointData.tempNormal !== null && pointData.tempNormal !== '' 
      ? parseFloat(pointData.tempNormal) 
      : null;
    const tLimit = pointData.tempLimit !== undefined && pointData.tempLimit !== null && pointData.tempLimit !== '' 
      ? parseFloat(pointData.tempLimit) 
      : null;

    const dosageNorm = normalizeDosageForBackend(pointData.quantity, pointData.quantityUnit);

    const createdPt = await prisma.lubricationPoint.create({
      data: {
        equipmentId,
        name: pointData.name,
        lubricantId: resolvedLubeId,
        quantity: dosageNorm.quantity,
        quantityUnit: dosageNorm.quantityUnit,
        frequencyDays: parseInt(pointData.frequencyDays !== undefined && pointData.frequencyDays !== null && pointData.frequencyDays !== '' ? pointData.frequencyDays : '30', 10),
        serviceType: pointData.serviceType || 'LUBRIFICACAO',
        numPoints: parseInt(pointData.numPoints !== undefined && pointData.numPoints !== null && pointData.numPoints !== '' ? pointData.numPoints : '1', 10),
        duration: pointData.duration || '00:15',
        pointType: pointData.pointType || 'ROTINA',
        startDate: pointData.startDate || '',
        tempNormal: tNormal,
        tempLimit: tLimit,
        requiresDeenergization: pointData.requiresDeenergization === true || pointData.requiresDeenergization === 'true',
        operationState: pointData.operationState || 'EM_OPERACAO',
        lubricationMethod: pointData.lubricationMethod || '',
        tenantId: equipment.tenantId
      }
    });

    // Automatically create a physical ScheduledTask for the lubrication point's start date
    if (createdPt.startDate) {
      try {
        const d = new Date();
        const todayStr = d.toLocaleDateString('en-CA', { timeZone: 'America/Bahia' });
        const status = createdPt.startDate < todayStr ? 'ATRASADA' : 'PENDENTE';

        await prisma.scheduledTask.create({
          data: {
            pointId: createdPt.id,
            date: createdPt.startDate,
            status,
            tenantId: equipment.tenantId
          }
        });
      } catch (err) {
        console.error('Erro ao gerar ScheduledTask inicial para novo ponto:', err);
      }
    }

    if (!skipNotification) {
      // Simple notification dispatch
      await prisma.notification.create({
        data: {
          tenantId: equipment.tenantId,
          title: 'Ponto de Lubrificação Ativo',
          message: `Adicionado novo ponto "${pointData.name}" para o equipamento "${equipment.name}".`,
          type: 'ASSETS'
        }
      }).catch(err => console.error('Erro ao gerar notificação de ponto:', err));
    }

    return createdPt;
  }

  /**
   * Retrieves full hierarchical structure for a selected tenant.
   */
  async getFullTenantAssetTree(tenantId) {
    return await prisma.area.findMany({
      where: { tenantId, isDeleted: false },
      include: {
        equipments: {
          where: { isDeleted: false },
          include: {
            points: {
              where: { isDeleted: false },
              include: {
                lubricant: true
              },
              orderBy: [
                { orderIndex: 'asc' },
                { name: 'asc' }
              ]
            }
          },
          orderBy: [
            { orderIndex: 'asc' },
            { name: 'asc' }
          ]
        }
      },
      orderBy: [
        { orderIndex: 'asc' },
        { name: 'asc' }
      ]
    });
  }

  /**
   * Retrieves only essential property fields from the tree to minimize bandwidth and processing requirements.
   */
  async getLightweightTenantAssetTree(tenantId) {
    return await prisma.area.findMany({
      where: { tenantId, isDeleted: false },
      include: {
        equipments: {
          where: { isDeleted: false },
          select: {
            id: true,
            name: true,
            tag: true,
            parentId: true,
            isActive: true,
            orderIndex: true,
            points: {
              where: { isDeleted: false },
              select: {
                id: true,
                name: true,
                equipmentId: true,
                lubricantId: true,
                quantity: true,
                quantityUnit: true,
                frequencyDays: true,
                serviceType: true,
                numPoints: true,
                duration: true,
                pointType: true,
                startDate: true,
                tempNormal: true,
                tempLimit: true,
                requiresDeenergization: true,
                operationState: true,
                lastPerformedAt: true,
                tenantId: true,
                isActive: true,
                orderIndex: true,
                lubricant: {
                  select: {
                    id: true,
                    name: true
                  }
                }
              },
              orderBy: [
                { orderIndex: 'asc' },
                { name: 'asc' }
              ]
            }
          },
          orderBy: [
            { orderIndex: 'asc' },
            { name: 'asc' }
          ]
        }
      },
      orderBy: [
        { orderIndex: 'asc' },
        { name: 'asc' }
      ]
    });
  }

  /**
   * Retrieves all points for execution routing.
   */
  async getPointsForRouting(tenantId) {
    return await prisma.lubricationPoint.findMany({
      where: {
        isDeleted: false,
        isActive: true,
        equipment: {
          isDeleted: false,
          isActive: true,
          area: {
            tenantId,
            isDeleted: false,
            isActive: true
          }
        }
      },
      include: {
        lubricant: true,
        equipment: {
          include: {
            area: true
          }
        }
      },
      orderBy: {
        name: 'asc'
      }
    });
  }

  // Lubricants CRUD
  async getLubricants(tenantId) {
    return await prisma.lubricant.findMany({
      where: { tenantId, isDeleted: false },
      orderBy: { name: 'asc' }
    });
  }

  async createLubricant(tenantId, data) {
    const lubricant = await prisma.lubricant.create({
      data: {
        name: data.name,
        type: data.type || 'GREASE',
        manufacturer: data.manufacturer || '',
        pricePerUnit: parseFloat(data.pricePerUnit) || 0,
        trackStock: !!data.trackStock,
        trackWaste: !!data.trackWaste,
        wastePricePerLiter: parseFloat(data.wastePricePerLiter) || 0,
        currentStock: parseFloat(data.currentStock) || 0,
        minimumStock: parseFloat(data.minimumStock) || 0,
        quantityUnit: data.quantityUnit || 'l',
        tenantId
      }
    });

    // Simple notification dispatch
    await prisma.notification.create({
      data: {
        tenantId,
        title: 'Lubrificante Cadastrado',
        message: `O produto "${lubricant.name}" (${lubricant.type === 'OIL' ? 'Óleo' : 'Graxa'}) do fabricante ${lubricant.manufacturer || 'Outros'} foi adicionado ao acervo.`,
        type: 'LUBRICANTS'
      }
    }).catch(err => console.error('Erro ao gerar notificação de lubrificante:', err));

    return lubricant;
  }

  async updateLubricant(id, data) {
    const original = await prisma.lubricant.findUnique({ where: { id } });
    const lubricant = await prisma.lubricant.update({
      where: { id },
      data: {
        name: data.name,
        type: data.type,
        manufacturer: data.manufacturer,
        pricePerUnit: parseFloat(data.pricePerUnit) || 0,
        trackStock: data.trackStock !== undefined ? !!data.trackStock : undefined,
        trackWaste: data.trackWaste !== undefined ? !!data.trackWaste : undefined,
        wastePricePerLiter: data.wastePricePerLiter !== undefined ? parseFloat(data.wastePricePerLiter) || 0 : undefined,
        currentStock: data.currentStock !== undefined ? parseFloat(data.currentStock) || 0 : undefined,
        minimumStock: data.minimumStock !== undefined ? parseFloat(data.minimumStock) || 0 : undefined,
        quantityUnit: data.quantityUnit !== undefined ? data.quantityUnit : undefined
      }
    });

    if (original) {
      await prisma.notification.create({
        data: {
          tenantId: original.tenantId,
          title: 'Lubrificante Atualizado',
          message: `O lubrificante "${original.name}" teve suas configurações/estoques atualizados na plataforma.`,
          type: 'LUBRICANTS'
        }
      }).catch(err => console.error('Erro ao gerar notificação de atualização de lubrificante:', err));
    }

    return lubricant;
  }

  async deleteLubricant(id, tenantId) {
    const original = await prisma.lubricant.findUnique({ where: { id, tenantId } });
    if (!original) return null;

    const updated = await prisma.lubricant.update({
      where: { id },
      data: { isDeleted: true }
    });

    await prisma.notification.create({
      data: {
        tenantId: original.tenantId,
        title: 'Lubrificante Removido',
        message: `O lubrificante "${original.name}" foi removido do catálogo de produtos ativos.`,
        type: 'LUBRICANTS'
      }
    }).catch(err => console.error('Erro ao gerar notificação de remoção de lubrificante:', err));

    return updated;
  }

  // Sustainability Logs and Stock Handling
  async createStockTransaction(tenantId, data) {
    const { lubricantId, type, quantity, performedBy, notes } = data;
    const qty = parseFloat(quantity) || 0;

    return await prisma.$transaction(async (tx) => {
      // 1. Create the sustainability log entry
      const log = await tx.sustainabilityLog.create({
        data: {
          lubricantId,
          type, // STOCK_IN, STOCK_OUT, WASTE_GENERATED
          quantity: qty,
          performedBy: performedBy || 'Sistema',
          notes: notes || null,
          tenantId
        }
      });

      // 2. Adjust core stock if stock transaction
      if (type === 'STOCK_IN') {
        await tx.lubricant.update({
          where: { id: lubricantId },
          data: {
            currentStock: {
              increment: qty
            }
          }
        });
      } else if (type === 'STOCK_OUT') {
        await tx.lubricant.update({
          where: { id: lubricantId },
          data: {
            currentStock: {
              decrement: qty
            }
          }
        });
      }

      return log;
    });
  }

  async getSustainabilityLogs(tenantId, options = {}) {
    const { lubricantId = null, limit = null, page = null, pageSize = null, type = null, search = null } = options;
    const where = { tenantId };
    
    if (lubricantId) {
      where.lubricantId = lubricantId;
    }
    
    if (type && type !== 'all') {
      where.type = type;
    }
    
    if (search && search.trim() !== '') {
      const term = search.trim();
      where.OR = [
        { performedBy: { contains: term, mode: 'insensitive' } },
        { notes: { contains: term, mode: 'insensitive' } },
        { lubricant: { name: { contains: term, mode: 'insensitive' } } }
      ];
    }
    
    const queryOptions = {
      where,
      orderBy: { performedAt: 'desc' },
      include: {
        lubricant: true
      }
    };
    
    if (limit) {
      queryOptions.take = parseInt(limit, 10);
    } else if (page && pageSize) {
      const p = parseInt(page, 10);
      const size = parseInt(pageSize, 10);
      queryOptions.skip = (p - 1) * size;
      queryOptions.take = size;
    }
    
    const [logs, total] = await Promise.all([
      prisma.sustainabilityLog.findMany(queryOptions),
      prisma.sustainabilityLog.count({ where })
    ]);
    
    return { logs, total };
  }

  // EquipmentAlerts CRUD
  async getAlerts(tenantId) {
    return await prisma.equipmentAlert.findMany({
      where: { tenantId },
      include: {
        logEntries: true,
        equipment: {
          select: {
            tag: true
          }
        }
      },
      orderBy: { triggeredAt: 'desc' }
    });
  }

  async createAlert(tenantId, data) {
    const equip = await prisma.equipment.findUnique({
      where: { id: data.equipmentId },
      include: { area: true }
    });

    const equipmentName = equip ? equip.name : (data.equipmentName || 'Equipamento');
    const areaId = equip ? equip.areaId : (data.areaId || '');
    const areaName = equip ? equip.area.name : (data.areaName || '');

    const alert = await prisma.equipmentAlert.create({
      data: {
        equipmentId: data.equipmentId,
        equipmentName,
        areaId,
        areaName,
        type: data.type,
        severity: data.severity || 'CRITICAL',
        status: data.status || 'PENDING',
        description: data.description,
        details: data.details,
        evidencePhoto: data.evidencePhoto,
        triggeredBy: data.triggeredBy || 'Sistema',
        triggeredAt: data.triggeredAt ? new Date(data.triggeredAt) : new Date(),
        tenantId,
        pointId: data.pointId,
        pointName: data.pointName
      }
    });

    // Create default INITIAL log entry
    await prisma.alertLogEntry.create({
      data: {
        alertId: alert.id,
        action: 'TRIGGERED',
        newStatus: 'PENDING',
        details: `Alerta inicial de ${data.type === 'OIL_LEAK' ? 'Vazamento de Óleo' : 'Vibração excessiva'} registrado. Descrição: ${data.description}`,
        performedBy: data.triggeredBy || 'Sistema',
        performedAt: new Date(),
        tenantId
      }
    });

    return alert;
  }

  async updateAlert(id, tenantId, data) {
    const existing = await prisma.equipmentAlert.findUnique({
      where: { id, tenantId }
    });

    if (!existing) {
      throw new Error('Alerta não encontrado.');
    }

    const updatedAlert = await prisma.equipmentAlert.update({
      where: { id },
      data: {
        status: data.status,
        resolvedBy: data.status === 'RESOLVED' ? (data.resolvedBy || 'Operador') : null,
        resolvedAt: data.status === 'RESOLVED' ? new Date() : null,
        details: data.details,
        evidencePhoto: data.evidencePhoto !== undefined ? data.evidencePhoto : undefined
      }
    });

    // Create log entry for the update
    await prisma.alertLogEntry.create({
      data: {
        alertId: id,
        action: 'STATUS_CHANGED',
        previousStatus: existing.status,
        newStatus: data.status,
        details: data.statusComment || `O status do alerta foi modificado para ${data.status}.`,
        performedBy: data.performedBy || 'Operador',
        performedAt: new Date(),
        tenantId
      }
    });

    return updatedAlert;
  }

  async deleteAlert(id, tenantId) {
    return await prisma.equipmentAlert.delete({
      where: { id, tenantId }
    });
  }

  // Areas Update & Delete
  async updateArea(id, data, tenantId) {
    const original = await prisma.area.findUnique({ where: { id } });
    const area = await prisma.area.update({
      where: { id, tenantId },
      data: {
        name: data.name,
        orderIndex: data.orderIndex !== undefined ? parseInt(data.orderIndex, 10) : undefined,
        isActive: data.isActive !== undefined ? !!data.isActive : undefined
      }
    });

    if (original && data.name && original.name !== data.name) {
      await prisma.notification.create({
        data: {
          tenantId: original.tenantId,
          title: 'Área Atualizada',
          message: `A área operacional "${original.name}" foi renomeada para "${data.name}".`,
          type: 'ASSETS'
        }
      }).catch(err => console.error('Erro ao gerar notificação de área:', err));
    }

    return area;
  }

  async deleteArea(id) {
    const original = await prisma.area.findUnique({ where: { id } });
    if (!original) return null;

    const updated = await prisma.area.update({
      where: { id },
      data: { isDeleted: true }
    });

    // Cascade soft delete to child equipments
    await prisma.equipment.updateMany({
      where: { areaId: id },
      data: { isDeleted: true }
    });

    // Cascade soft delete to child points
    await prisma.lubricationPoint.updateMany({
      where: {
        equipment: {
          areaId: id
        }
      },
      data: { isDeleted: true }
    });

    await prisma.notification.create({
      data: {
        tenantId: original.tenantId,
        title: 'Área Removida',
        message: `A área operacional "${original.name}" e seus equipamentos vinculados foram removidos do software por um administrador.`,
        type: 'ASSETS'
      }
    }).catch(err => console.error('Erro ao gerar notificação de remoção de área:', err));

    return updated;
  }

  // Equipments Update & Delete
  async updateEquipment(id, data, tenantId) {
    const original = await prisma.equipment.findUnique({ where: { id } });
    const equipment = await prisma.equipment.update({
      where: { id, tenantId },
      data: {
        name: data.name,
        tag: data.tag,
        orderIndex: data.orderIndex !== undefined ? parseInt(data.orderIndex, 10) : undefined,
        isActive: data.isActive !== undefined ? !!data.isActive : undefined
      }
    });

    if (original && data.name && original.name !== data.name) {
      await prisma.notification.create({
        data: {
          tenantId: original.tenantId,
          title: 'Ativo Atualizado',
          message: `O equipamento "${original.name}" foi alterado de nome para "${data.name}" ${data.tag ? `(TAG: ${data.tag})` : ''}.`,
          type: 'ASSETS'
        }
      }).catch(err => console.error('Erro ao gerar notificação de equipamento:', err));
    }

    return equipment;
  }

  async deleteEquipment(id) {
    const original = await prisma.equipment.findUnique({ where: { id } });
    if (!original) return null;

    const updated = await prisma.equipment.update({
      where: { id },
      data: { isDeleted: true }
    });

    // Cascade soft delete to child points of this equipment
    await prisma.lubricationPoint.updateMany({
      where: { equipmentId: id },
      data: { isDeleted: true }
    });

    await prisma.notification.create({
      data: {
        tenantId: original.tenantId,
        title: 'Ativo Removido',
        message: `O equipamento/ativo "${original.name}" ${original.tag ? `(TAG: ${original.tag})` : ''} e seus pontos de lubrificação foram removidos do software por um administrador.`,
        type: 'ASSETS'
      }
    }).catch(err => console.error('Erro ao gerar notificação de remoção de ativo:', err));

    return updated;
  }

  // Points Update & Delete
  async updatePoint(id, data, tenantId) {
    let resolvedLubeId = data.lubricantId;
    if (resolvedLubeId) {
      const existingLube = await prisma.lubricant.findFirst({
        where: {
          tenantId,
          OR: [
            { id: resolvedLubeId },
            { name: resolvedLubeId }
          ]
        }
      });
      if (existingLube) {
        resolvedLubeId = existingLube.id;
      } else {
        const pointObj = await prisma.lubricationPoint.findUnique({ where: { id } });
        if (!pointObj) {
          throw new Error('Ponto de lubrificação não encontrado.');
        }
        const newLube = await prisma.lubricant.create({
          data: {
            name: data.lubricantId,
            type: 'GREASE',
            manufacturer: 'Geral',
            tenantId: pointObj.tenantId
          }
        });
        resolvedLubeId = newLube.id;
      }
    }

    let updatedQty = undefined;
    let updatedUnit = undefined;
    if (data.quantity !== undefined || data.quantityUnit !== undefined) {
      const originalPt = await prisma.lubricationPoint.findUnique({ where: { id } });
      const rawQ = data.quantity !== undefined ? data.quantity : (originalPt ? originalPt.quantity : 0);
      const rawU = data.quantityUnit !== undefined ? data.quantityUnit : (originalPt ? originalPt.quantityUnit : 'g');
      const norm = normalizeDosageForBackend(rawQ, rawU);
      updatedQty = norm.quantity;
      updatedUnit = norm.quantityUnit;
    }

    const original = await prisma.lubricationPoint.findUnique({ where: { id } });
    const updatedPt = await prisma.lubricationPoint.update({
      where: { id },
      data: {
        name: data.name,
        lubricantId: resolvedLubeId || undefined,
        quantity: updatedQty,
        quantityUnit: updatedUnit,
        frequencyDays: data.frequencyDays !== undefined ? parseInt(data.frequencyDays, 10) : undefined,
        serviceType: data.serviceType || undefined,
        numPoints: data.numPoints !== undefined ? parseInt(data.numPoints, 10) : undefined,
        duration: data.duration || undefined,
        pointType: data.pointType || undefined,
        startDate: data.startDate || undefined,
        tempNormal: data.tempNormal !== undefined ? (data.tempNormal === '' || data.tempNormal === null ? null : parseFloat(data.tempNormal)) : undefined,
        tempLimit: data.tempLimit !== undefined ? (data.tempLimit === '' || data.tempLimit === null ? null : parseFloat(data.tempLimit)) : undefined,
        requiresDeenergization: data.requiresDeenergization !== undefined ? data.requiresDeenergization : undefined,
        operationState: data.operationState || undefined,
        lubricationMethod: data.lubricationMethod !== undefined ? data.lubricationMethod : undefined,
        orderIndex: data.orderIndex !== undefined ? parseInt(data.orderIndex, 10) : undefined,
        isActive: data.isActive !== undefined ? !!data.isActive : undefined
      }
    });

    if (original && data.name && original.name !== data.name) {
      await prisma.notification.create({
        data: {
          tenantId: original.tenantId,
          title: 'Ponto de Lubrificação Alterado',
          message: `O ponto de lubrificação "${original.name}" teve seus parâmetros operacionais atualizados.`,
          type: 'ASSETS'
        }
      }).catch(err => console.error('Erro ao gerar notificação de ponto atualizado:', err));
    }

    return updatedPt;
  }

  async reorderAssets(tenantId, items) {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      if (!item.id || !item.type) continue;
      const orderIndex = typeof item.orderIndex === 'number' ? item.orderIndex : 0;
      if (item.type === 'AREA') {
        await prisma.area.updateMany({
          where: { id: item.id, tenantId },
          data: { orderIndex }
        });
      } else if (item.type === 'EQUIPMENT') {
        await prisma.equipment.updateMany({
          where: { id: item.id, tenantId },
          data: { orderIndex }
        });
      } else if (item.type === 'POINT') {
        await prisma.lubricationPoint.updateMany({
          where: { id: item.id, tenantId },
          data: { orderIndex }
        });
      }
    }
  }

  async deletePoint(id) {
    const original = await prisma.lubricationPoint.findUnique({ where: { id } });
    if (!original) return null;

    const updated = await prisma.lubricationPoint.update({
      where: { id },
      data: { isDeleted: true }
    });

    await prisma.notification.create({
      data: {
        tenantId: original.tenantId,
        title: 'Ponto de Lubrificação Removido',
        message: `O ponto de lubrificação "${original.name}" foi removido do software por um administrador.`,
        type: 'ASSETS'
      }
    }).catch(err => console.error('Erro ao gerar notificação de remoção de ponto:', err));

    return updated;
  }

  async getCheckLogs(tenantId, targetId = null) {
    const where = { tenantId };
    if (targetId) {
      where.targetId = targetId;
    }
    return await prisma.assetCheckLog.findMany({
      where,
      orderBy: { createdAt: 'desc' }
    });
  }

  async createCheckLog(tenantId, userId, userName, data) {
    let problemsStr = '';
    if (Array.isArray(data.problems)) {
      problemsStr = data.problems.join(', ');
    } else {
      problemsStr = data.problems || '';
    }

    let areaId = '';
    let areaName = '';
    let equipmentId = '';
    let equipmentName = '';
    let pointId = null;
    let pointName = null;

    const targetId = data.targetId;
    const targetType = data.targetType;
    let resolvedTargetName = data.targetName || 'Item Desconhecido';

    if (targetType === 'POINT' || targetType === 'LUBRICATION_POINT') {
      const pt = await prisma.lubricationPoint.findUnique({
        where: { id: targetId },
        include: { equipment: { include: { area: true } } }
      });
      if (pt) {
        pointId = pt.id;
        pointName = pt.name;
        resolvedTargetName = pt.name;
        equipmentId = pt.equipmentId;
        equipmentName = pt.equipment.name;
        areaId = pt.equipment.areaId;
        areaName = pt.equipment.area.name;
      }
    } else if (targetType === 'EQUIPMENT') {
      const eq = await prisma.equipment.findUnique({
        where: { id: targetId },
        include: { area: true }
      });
      if (eq) {
        resolvedTargetName = eq.name;
        equipmentId = eq.id;
        equipmentName = eq.name;
        areaId = eq.areaId;
        areaName = eq.area.name;
      }
    } else if (targetType === 'AREA') {
      const ar = await prisma.area.findUnique({
        where: { id: targetId }
      });
      if (ar) {
        resolvedTargetName = ar.name;
        areaId = ar.id;
        areaName = ar.name;
      }
    }

    const log = await prisma.assetCheckLog.create({
      data: {
        targetType,
        targetId,
        targetName: resolvedTargetName,
        problems: problemsStr,
        notes: data.notes || '',
        evidencePhoto: data.evidencePhoto || null,
        isProblem: !!data.isProblem,
        userId,
        userName,
        tenantId
      }
    });

    if (data.isProblem) {
      let desc = `Problema relatado via checklist em ${targetType === 'AREA' ? 'Área' : targetType === 'EQUIPMENT' ? 'Equipamento' : 'Ponto'}: ${resolvedTargetName}.`;
      if (problemsStr) {
        desc += ` Problemas: ${problemsStr}.`;
      }
      if (data.notes) {
        desc += ` Obs: ${data.notes}`;
      }

      let finalEquipId = equipmentId;
      let finalEquipName = equipmentName || 'Sem equipamento associado';

      if (!finalEquipId && areaId) {
        const firstEq = await prisma.equipment.findFirst({
          where: { areaId }
        });
        if (firstEq) {
          finalEquipId = firstEq.id;
          finalEquipName = firstEq.name;
        } else {
          finalEquipId = 'area-level-placeholder';
        }
      }

      if (!finalEquipId) {
        finalEquipId = 'checklist-level-placeholder';
      }

      const alert = await prisma.equipmentAlert.create({
        data: {
          equipmentId: finalEquipId,
          equipmentName: finalEquipName,
          areaId: areaId || 'system-area',
          areaName: areaName || 'Sistema',
          type: 'CHECKLIST_REPORT',
          severity: 'CRITICAL',
          status: 'PENDING',
          description: desc,
          details: `Relatado por ${userName} em ${new Date().toLocaleString('pt-BR')}`,
          evidencePhoto: data.evidencePhoto || null,
          triggeredBy: userName,
          triggeredAt: new Date(),
          tenantId,
          pointId,
          pointName
        }
      });

      await prisma.alertLogEntry.create({
        data: {
          alertId: alert.id,
          action: 'TRIGGERED',
          newStatus: 'PENDING',
          details: `Alerta gerado automaticamente a partir de checklist com problemas marcados pelo técnico desde a hierarquia.`,
          performedBy: userName,
          performedAt: new Date(),
          tenantId
        }
      });
    }

    return log;
  }
}

module.exports = new AssetService();
