const assetService = require('../services/assetService');
const { prisma } = require('../config/db');
const cache = require('../utils/cache');
const { saveBase64Image } = require('../utils/uploadHelper');

function invalidateAssetCache(tenantId) {
  cache.delByPrefix(`${tenantId}:assets:tree:`);
  cache.delByPrefix(`${tenantId}:assets:routing-points`);
}

class AssetController {
  /**
   * Registers a new area within tenant isolation parameters.
   */
  async addArea(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const { name } = req.body;

      if (!name) {
        return res.status(400).json({
          success: false,
          message: 'O nome da área é um parâmetro obrigatório.'
        });
      }

      const area = await assetService.createArea(tenantId, name);
      invalidateAssetCache(tenantId);
      res.status(210).json({
        success: true,
        message: 'Área fabril cadastrada com sucesso!',
        area
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Registers a piece of equipment to a given area.
   */
  async addEquipment(req, res, next) {
    try {
      const { name, tag, areaId, parentId } = req.body;
      const { tenantId } = req.user;
      const targetParentId = parentId || areaId;


      if (!name || !targetParentId) {
        return res.status(400).json({
          success: false,
          message: 'Os campos nome e areaId/parentId são obrigatórios.'
        });
      }

      const equipment = await assetService.createEquipment(targetParentId, name, tag, false, tenantId);
      invalidateAssetCache(req.user.tenantId);
      res.status(201).json({
        success: true,
        message: 'Equipamento registrado com sucesso!',
        equipment
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Adds a lubrication point (like a valve, bearing, gear, etc.) to given equipment.
   */
  async addLubricationPoint(req, res, next) {
    try {
      const { equipmentId, name, lubricantId, serviceType } = req.body;

      const isLubrication = !serviceType || serviceType === 'LUBRIFICACAO';

      if (!equipmentId || !name || (isLubrication && !lubricantId)) {
        return res.status(400).json({
          success: false,
          message: isLubrication 
            ? 'Os parâmetros equipmentId, name e lubricantId são obrigatórios para serviços do tipo Lubrificação.'
            : 'Os parâmetros equipmentId e name são obrigatórios.'
        });
      }

      const point = await assetService.createLubricationPoint(equipmentId, req.body);
      invalidateAssetCache(req.user.tenantId);

      res.status(201).json({
        success: true,
        message: 'Ponto de lubrificação de ativos cadastrado!',
        point
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Gets hierarchical active asset structures under a tenant context.
   */
  async fetchAssetTree(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const isLightweight = req.query.lightweight === 'true' || req.user.role === 'TECHNICIAN';
      
      const cacheKey = `${tenantId}:assets:tree:${isLightweight}:${req.user.role === 'TECHNICIAN' ? req.user.id : 'all'}`;
      const cachedData = cache.get(cacheKey);
      if (cachedData) {
        return res.status(200).json({
          success: true,
          data: cachedData
        });
      }

      let tree = isLightweight 
        ? await assetService.getLightweightTenantAssetTree(tenantId)
        : await assetService.getFullTenantAssetTree(tenantId);

      // If user is a technician, let's filter the tree based on allowedAssets
      if (req.user && req.user.role === 'TECHNICIAN') {
        const dbUser = await prisma.user.findUnique({
          where: { id: req.user.id },
          select: { allowedAssets: true }
        });

        if (dbUser && dbUser.allowedAssets) {
          const allowedIds = new Set(
            dbUser.allowedAssets.split(',')
              .map(id => id.trim())
              .filter(id => id.length > 0)
          );

          if (allowedIds.size > 0) {
            const filteredTree = [];
            for (const area of tree) {
              const isAreaAllowedDirectly = allowedIds.has(area.id);
              const filteredEquipments = [];

              for (const equip of (area.equipments || [])) {
                const isEquipAllowedDirectly = allowedIds.has(equip.id) || isAreaAllowedDirectly;
                const filteredPoints = [];

                for (const point of (equip.points || [])) {
                  const isPointAllowedDirectly = allowedIds.has(point.id) || isEquipAllowedDirectly;
                  if (isPointAllowedDirectly) {
                    filteredPoints.push(point);
                  }
                }

                if (filteredPoints.length > 0 || isEquipAllowedDirectly) {
                  filteredEquipments.push({
                    ...equip,
                    points: filteredPoints
                  });
                }
              }

              if (filteredEquipments.length > 0 || isAreaAllowedDirectly) {
                filteredTree.push({
                  ...area,
                  equipments: filteredEquipments
                });
              }
            }
            tree = filteredTree;
          }
        }
      }

      cache.set(cacheKey, tree, 300); // 5 minutes TTL

      res.status(200).json({
        success: true,
        data: tree
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Gets simple list of all points mapped to assets for technicians to work on.
   */
  async getRoutingPoints(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const cacheKey = `${tenantId}:assets:routing-points`;
      const cachedData = cache.get(cacheKey);
      if (cachedData) {
        return res.status(200).json({
          success: true,
          count: cachedData.length,
          points: cachedData
        });
      }

      const points = await assetService.getPointsForRouting(tenantId);
      cache.set(cacheKey, points, 300); // 5 minutes TTL

      res.status(200).json({
        success: true,
        count: points.length,
        points
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Lazily loads highly detailed point info, including nested lubricant settings like waste price
   */
  async getPointDetail(req, res, next) {
    try {
      const { id } = req.params;
      const point = await prisma.lubricationPoint.findUnique({
        where: { id },
        include: {
          lubricant: true,
          equipment: {
            include: {
              area: true
            }
          }
        }
      });
      if (!point) {
        return res.status(404).json({ success: false, message: 'Ponto não encontrado' });
      }
      if (point.equipment && point.equipment.area && point.equipment.area.tenantId !== req.user.tenantId) {
        return res.status(403).json({ success: false, message: 'Acesso não autorizado a este recurso' });
      }
      res.status(200).json({
        success: true,
        point
      });
    } catch (err) {
      next(err);
    }
  }

  // Area, Equipment, Point UPDATE & DELETE endpoints
  async changeArea(req, res, next) {
    try {
      const { id } = req.params;
      const area = await assetService.updateArea(id, req.body, req.user.tenantId);
      invalidateAssetCache(req.user.tenantId);
      res.status(200).json({
        success: true,
        message: 'Área modificada!',
        data: area
      });
    } catch (err) {
      next(err);
    }
  }

  async removeArea(req, res, next) {
    try {
      const { id } = req.params;
      await assetService.deleteArea(id);
      invalidateAssetCache(req.user.tenantId);
      res.status(200).json({
        success: true,
        message: 'Área removida!'
      });
    } catch (err) {
      next(err);
    }
  }

  async changeEquipment(req, res, next) {
    try {
      const { id } = req.params;
      const equipment = await assetService.updateEquipment(id, req.body, req.user.tenantId);
      invalidateAssetCache(req.user.tenantId);
      res.status(200).json({
        success: true,
        message: 'Equipamento modificado!',
        data: equipment
      });
    } catch (err) {
      next(err);
    }
  }

  async removeEquipment(req, res, next) {
    try {
      const { id } = req.params;
      await assetService.deleteEquipment(id);
      invalidateAssetCache(req.user.tenantId);
      res.status(200).json({
        success: true,
        message: 'Equipamento removido!'
      });
    } catch (err) {
      next(err);
    }
  }

  async changePoint(req, res, next) {
    try {
      const { id } = req.params;
      const point = await assetService.updatePoint(id, req.body, req.user.tenantId);
      invalidateAssetCache(req.user.tenantId);
      res.status(200).json({
        success: true,
        message: 'Ponto modificado!',
        data: point
      });
    } catch (err) {
      next(err);
    }
  }

  async removePoint(req, res, next) {
    try {
      const { id } = req.params;
      await assetService.deletePoint(id);
      invalidateAssetCache(req.user.tenantId);
      res.status(200).json({
        success: true,
        message: 'Ponto removido!'
      });
    } catch (err) {
      next(err);
    }
  }

  async reorderAssets(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const { items } = req.body;
      await assetService.reorderAssets(tenantId, items);
      invalidateAssetCache(tenantId);
      res.status(200).json({
        success: true,
        message: 'Ordem dos ativos atualizada com sucesso!'
      });
    } catch (err) {
      next(err);
    }
  }

  // Lubricants endpoints
  async fetchLubricants(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const cacheKey = `${tenantId}:assets:lubricants`;
      const cachedData = cache.get(cacheKey);
      if (cachedData) {
        return res.status(200).json({
          success: true,
          data: cachedData
        });
      }

      const lubricants = await assetService.getLubricants(tenantId);
      cache.set(cacheKey, lubricants, 600); // 10 minutes TTL

      res.status(200).json({
        success: true,
        data: lubricants
      });
    } catch (err) {
      next(err);
    }
  }

  async addLubricant(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const lubricant = await assetService.createLubricant(tenantId, req.body);
      cache.del(`${tenantId}:assets:lubricants`);
      res.status(201).json({
        success: true,
        message: 'Lubrificante registrado!',
        data: lubricant
      });
    } catch (err) {
      next(err);
    }
  }

  async updateLubricant(req, res, next) {
    try {
      const { id } = req.params;
      const lubricant = await assetService.updateLubricant(id, req.body);
      cache.del(`${req.user.tenantId}:assets:lubricants`);
      res.status(200).json({
        success: true,
        message: 'Lubrificante atualizado!',
        data: lubricant
      });
    } catch (err) {
      next(err);
    }
  }

  async deleteLubricant(req, res, next) {
    try {
      const { id } = req.params;
      await assetService.deleteLubricant(id, req.user.tenantId);
      cache.del(`${req.user.tenantId}:assets:lubricants`);
      res.status(200).json({
        success: true,
        message: 'Lubrificante excluído!'
      });
    } catch (err) {
      next(err);
    }
  }

  async createStockTransaction(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const payload = {
        ...req.body,
        performedBy: req.user.name || req.user.username || 'Sistema'
      };
      const log = await assetService.createStockTransaction(tenantId, payload);
      res.status(201).json({
        success: true,
        message: 'Lançamento de estoque registrado com sucesso',
        data: log
      });
    } catch (err) {
      next(err);
    }
  }

  async fetchSustainabilityLogs(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const { lubricantId = null, limit = null, page = null, pageSize = null, type = null, search = null } = req.query;
      const { logs, total } = await assetService.getSustainabilityLogs(tenantId, {
        lubricantId,
        limit,
        page,
        pageSize,
        type,
        search
      });
      res.status(200).json({
        success: true,
        data: logs,
        total
      });
    } catch (err) {
      next(err);
    }
  }

  // Alerts endpoints
  async fetchAlerts(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const alerts = await assetService.getAlerts(tenantId);
      res.status(200).json({
        success: true,
        data: alerts
      });
    } catch (err) {
      next(err);
    }
  }

  async addAlert(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const companyId = req.user.companyId || tenantId;
      if (req.body && req.body.evidencePhoto) {
        req.body.evidencePhoto = await saveBase64Image(req.body.evidencePhoto, companyId);
      }
      const alert = await assetService.createAlert(tenantId, req.body);
      res.status(201).json({
        success: true,
        message: 'Alerta de equipamento registrado!',
        data: alert
      });
    } catch (err) {
      next(err);
    }
  }

  async updateAlert(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const companyId = req.user.companyId || tenantId;
      if (req.body && req.body.evidencePhoto) {
        req.body.evidencePhoto = await saveBase64Image(req.body.evidencePhoto, companyId);
      }
      const { id } = req.params;
      const alert = await assetService.updateAlert(id, tenantId, req.body);
      res.status(200).json({
        success: true,
        message: 'Alerta de equipamento atualizado!',
        data: alert
      });
    } catch (err) {
      next(err);
    }
  }

  async deleteAlert(req, res, next) {
    try {
      const { id } = req.params;
      await assetService.deleteAlert(id, req.user.tenantId);
      res.status(200).json({
        success: true,
        message: 'Alerta excluído!'
      });
    } catch (err) {
      next(err);
    }
  }

  // Notifications endpoints
  async fetchNotifications(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const userId = req.user.id;

      const notificationService = require('../services/notificationService');
      const notifications = await notificationService.getNotifications(tenantId, userId);

      res.status(200).json({
        success: true,
        data: notifications
      });
    } catch (err) {
      next(err);
    }
  }

  async clearNotifications(req, res, next) {
    try {
      const userId = req.user.id;
      const tenantId = req.user.tenantId;
      const { notificationIds } = req.body;
      if (!Array.isArray(notificationIds) || notificationIds.length === 0) {
        return res.status(200).json({
          success: true,
          message: 'Nenhuma notificação informada para limpar.'
        });
      }
      
      const { prisma } = require('../config/db');
      await prisma.notification.updateMany({
        where: {
          id: { in: notificationIds },
          tenantId,
          userId
        },
        data: {
          deletedAt: new Date()
        }
      });
      
      res.status(200).json({
        success: true,
        message: 'Notificações limpas com sucesso no banco de dados!'
      });
    } catch (err) {
      next(err);
    }
  }

  async markAllNotificationsRead(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const userId = req.user.id;
      const notificationService = require('../services/notificationService');
      await notificationService.markAllAsRead(tenantId, userId);
      res.status(200).json({
        success: true,
        message: 'Todas as notificações marcadas como lidas!'
      });
    } catch (err) {
      next(err);
    }
  }

  async addNotification(req, res, next) {
    try {
      const { title, message, type, targetAudience, userIds } = req.body;
      const notificationService = require('../services/notificationService');
      const targetTenant = req.user.tenantId;
      const notification = await notificationService.createNotification({
        tenantId: targetTenant,
        title,
        message,
        type: type || 'INFO',
        targetAudience,
        userIds
      });
      res.status(201).json({
        success: true,
        data: notification
      });
    } catch (err) {
      next(err);
    }
  }

  async getVapidPublicKey(req, res, next) {
    try {
      const notificationService = require('../services/notificationService');
      const publicKey = notificationService.getVapidPublicKey();
      res.status(200).json({
        success: true,
        publicKey
      });
    } catch (err) {
      next(err);
    }
  }

  async subscribePush(req, res, next) {
    try {
      const { subscription, userId, tenantId, deviceId, userAgent } = req.body;
      const notificationService = require('../services/notificationService');
      const forwarded = req.headers['x-forwarded-for'];
      const clientIp = forwarded ? forwarded.split(',')[0].trim() : (req.socket.remoteAddress || '127.0.0.1');

      const sub = await notificationService.saveSubscription({
        subscription,
        userId: userId || req.user?.id,
        tenantId: tenantId || req.user?.tenantId,
        deviceId,
        userAgent: userAgent || req.headers['user-agent'],
        ipAddress: clientIp
      });
      res.status(200).json({
        success: true,
        data: sub
      });
    } catch (err) {
      next(err);
    }
  }

  // Checklist endpoints
  async fetchCheckLogs(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const { targetId } = req.query;
      const logs = await assetService.getCheckLogs(tenantId, targetId);
      res.status(200).json({
        success: true,
        data: logs
      });
    } catch (err) {
      next(err);
    }
  }

  async addCheckLog(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const companyId = req.user.companyId || tenantId;
      const userId = req.user.id;
      const userName = req.user.name || 'Técnico';
      if (req.body && req.body.evidencePhoto) {
        req.body.evidencePhoto = await saveBase64Image(req.body.evidencePhoto, companyId);
      }
      const log = await assetService.createCheckLog(tenantId, userId, userName, req.body);
      res.status(201).json({
        success: true,
        message: 'Registro de checklist salvo com sucesso!',
        data: log
      });
    } catch (err) {
      next(err);
    }
  }

  async getPushStatus(req, res, next) {
    try {
      const { deviceId } = req.query;
      if (!deviceId) {
        return res.status(400).json({ success: false, message: 'deviceId é obrigatório.' });
      }

      const { prisma } = require('../config/db');
      const sub = await prisma.pushSubscription.findFirst({
        where: { deviceId }
      });

      if (!sub) {
        return res.status(200).json({
          success: true,
          registered: false,
          message: 'Nenhum dispositivo de notificação push cadastrado para este deviceId.'
        });
      }

      // Mask endpoint so only a snippet of it is shown (first 15 and last 15 chars, with ... in between)
      const endpoint = sub.endpoint || '';
      let maskedEndpoint = 'Nenhum token ativo';
      if (endpoint) {
        if (endpoint.length > 30) {
          maskedEndpoint = endpoint.substring(0, 15) + '...' + endpoint.substring(endpoint.length - 15);
        } else {
          maskedEndpoint = endpoint;
        }
      }

      res.status(200).json({
        success: true,
        registered: true,
        data: {
          id: sub.id,
          maskedEndpoint,
          lastActive: sub.lastActive,
          userAgent: sub.userAgent
        }
      });
    } catch (err) {
      next(err);
    }
  }

  async testCurrentPush(req, res, next) {
    try {
      const { deviceId } = req.query;
      if (!deviceId) {
        return res.status(400).json({ success: false, message: 'deviceId é obrigatório.' });
      }

      const { prisma } = require('../config/db');
      const sub = await prisma.pushSubscription.findFirst({
        where: { deviceId }
      });

      if (!sub) {
        return res.status(404).json({ success: false, message: 'Dispositivo não encontrado no banco de dados. Cadastre as notificações primeiro.' });
      }

      const notificationService = require('../services/notificationService');
      await notificationService.sendTestPush(sub.id);

      res.status(200).json({
        success: true,
        message: 'Notificação push de teste enviada com sucesso!'
      });
    } catch (err) {
      next(err);
    }
  }

  // Manufacturers endpoints
  async fetchManufacturers(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const cacheKey = `${tenantId}:assets:manufacturers`;
      const cachedData = cache.get(cacheKey);
      if (cachedData) {
        return res.status(200).json({ success: true, data: cachedData });
      }

      const data = await prisma.manufacturer.findMany({
        where: { tenantId },
        orderBy: { name: 'asc' }
      });
      cache.set(cacheKey, data, 900); // 15 minutes TTL

      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async addManufacturer(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const { name } = req.body;
      if (!name) {
        return res.status(400).json({ success: false, message: 'Nome do fabricante é obrigatório.' });
      }
      const existing = await prisma.manufacturer.findFirst({
        where: { name, tenantId }
      });
      if (existing) {
        return res.status(400).json({ success: false, message: 'Fabricante já cadastrado.' });
      }
      const manufacturer = await prisma.manufacturer.create({
        data: { name, tenantId }
      });
      cache.del(`${tenantId}:assets:manufacturers`);
      res.status(201).json({ success: true, data: manufacturer });
    } catch (err) {
      next(err);
    }
  }

  async deleteManufacturer(req, res, next) {
    try {
      const { id } = req.params;
      const tenantId = req.user.tenantId;
      const mfr = await prisma.manufacturer.findUnique({ where: { id } });
      if (!mfr) {
        return res.status(404).json({ success: false, message: 'Fabricante não encontrado.' });
      }
      if (mfr.tenantId !== tenantId) {
        return res.status(403).json({ success: false, message: 'Não autorizado.' });
      }
      const hasLubricant = await prisma.lubricant.findFirst({
        where: { manufacturer: mfr.name, tenantId, isDeleted: false }
      });
      if (hasLubricant) {
        return res.status(400).json({ success: false, message: 'Não é possível remover o fabricante pois existem lubrificantes associados a ele.' });
      }
      await prisma.manufacturer.delete({ where: { id } });
      cache.del(`${tenantId}:assets:manufacturers`);
      res.status(200).json({ success: true, message: 'Fabricante removido com sucesso!' });
    } catch (err) {
      next(err);
    }
  }

  // MaterialTypes endpoints
  async fetchMaterialTypes(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const cacheKey = `${tenantId}:assets:material-types`;
      const cachedData = cache.get(cacheKey);
      if (cachedData) {
        return res.status(200).json({ success: true, data: cachedData });
      }

      const data = await prisma.materialType.findMany({
        where: { tenantId },
        orderBy: { name: 'asc' }
      });
      cache.set(cacheKey, data, 900); // 15 minutes TTL

      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async addMaterialType(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const { name } = req.body;
      if (!name) {
        return res.status(400).json({ success: false, message: 'Nome do tipo é obrigatório.' });
      }
      const existing = await prisma.materialType.findFirst({
        where: { name, tenantId }
      });
      if (existing) {
        return res.status(400).json({ success: false, message: 'Tipo já cadastrado.' });
      }
      const materialType = await prisma.materialType.create({
        data: { name, tenantId }
      });
      cache.del(`${tenantId}:assets:material-types`);
      res.status(201).json({ success: true, data: materialType });
    } catch (err) {
      next(err);
    }
  }

  async deleteMaterialType(req, res, next) {
    try {
      const { id } = req.params;
      const tenantId = req.user.tenantId;
      const typeObj = await prisma.materialType.findUnique({ where: { id } });
      if (!typeObj) {
        return res.status(404).json({ success: false, message: 'Tipo não encontrado.' });
      }
      if (typeObj.tenantId !== tenantId) {
        return res.status(403).json({ success: false, message: 'Não autorizado.' });
      }
      const hasLubricant = await prisma.lubricant.findFirst({
        where: { type: typeObj.name, tenantId, isDeleted: false }
      });
      if (hasLubricant) {
        return res.status(400).json({ success: false, message: 'Não é possível remover o tipo pois existem lubrificantes associados a ele.' });
      }
      await prisma.materialType.delete({ where: { id } });
      cache.del(`${tenantId}:assets:material-types`);
      res.status(200).json({ success: true, message: 'Tipo removido com sucesso!' });
    } catch (err) {
      next(err);
    }
  }

  // LubricationSystems endpoints
  async fetchLubricationSystems(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const cacheKey = `${tenantId}:assets:lubrication-systems`;
      const cachedData = cache.get(cacheKey);
      if (cachedData) {
        return res.status(200).json({ success: true, data: cachedData });
      }

      const data = await prisma.lubricationSystem.findMany({
        where: { tenantId },
        orderBy: { description: 'asc' }
      });
      cache.set(cacheKey, data, 900); // 15 minutes TTL

      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async addLubricationSystem(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const { description, name } = req.body;
      const desc = description || name;
      if (!desc) {
        return res.status(400).json({ success: false, message: 'Descrição do método é obrigatória.' });
      }
      const existing = await prisma.lubricationSystem.findFirst({
        where: { description: desc, tenantId }
      });
      if (existing) {
        return res.status(400).json({ success: false, message: 'Método já cadastrado.' });
      }
      const system = await prisma.lubricationSystem.create({
        data: { description: desc, tenantId }
      });
      cache.del(`${tenantId}:assets:lubrication-systems`);
      res.status(201).json({ success: true, data: system });
    } catch (err) {
      next(err);
    }
  }

  async deleteLubricationSystem(req, res, next) {
    try {
      const { id } = req.params;
      const tenantId = req.user.tenantId;
      const system = await prisma.lubricationSystem.findUnique({ where: { id } });
      if (!system) {
        return res.status(404).json({ success: false, message: 'Método não encontrado.' });
      }
      if (system.tenantId !== tenantId) {
        return res.status(403).json({ success: false, message: 'Não autorizado.' });
      }
      const hasPoint = await prisma.lubricationPoint.findFirst({
        where: { lubricationMethod: system.description, tenantId, isDeleted: false }
      });
      if (hasPoint) {
        return res.status(400).json({ success: false, message: 'Não é possível remover o método pois existem pontos de lubrificação associados a ele.' });
      }
      await prisma.lubricationSystem.delete({ where: { id } });
      cache.del(`${tenantId}:assets:lubrication-systems`);
      res.status(200).json({ success: true, message: 'Método de lubrificação removido!' });
    } catch (err) {
      next(err);
    }
  }

  // ServiceTypes endpoints
  async fetchServiceTypes(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const cacheKey = `${tenantId}:assets:service-types`;
      const cachedData = cache.get(cacheKey);
      if (cachedData) {
        return res.status(200).json({ success: true, data: cachedData });
      }

      const data = await prisma.serviceType.findMany({
        where: { tenantId },
        orderBy: { name: 'asc' }
      });
      cache.set(cacheKey, data, 900); // 15 minutes TTL

      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async addServiceType(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const { id, name } = req.body;
      if (!name) {
        return res.status(400).json({ success: false, message: 'Nome do tipo de serviço é obrigatório.' });
      }
      const existing = await prisma.serviceType.findFirst({
        where: { name, tenantId }
      });
      if (existing) {
        return res.status(400).json({ success: false, message: 'Tipo de serviço já cadastrado.' });
      }
      const serviceType = await prisma.serviceType.create({
        data: { id: id || undefined, name, tenantId }
      });
      cache.del(`${tenantId}:assets:service-types`);
      res.status(201).json({ success: true, data: serviceType });
    } catch (err) {
      next(err);
    }
  }

  async deleteServiceType(req, res, next) {
    try {
      const { id } = req.params;
      const tenantId = req.user.tenantId;
      const typeObj = await prisma.serviceType.findFirst({
        where: { id, tenantId }
      });
      if (!typeObj) {
        return res.status(404).json({ success: false, message: 'Tipo de serviço não encontrado.' });
      }
      await prisma.serviceType.deleteMany({
        where: { id, tenantId }
      });
      cache.del(`${tenantId}:assets:service-types`);
      res.status(200).json({ success: true, message: 'Tipo de serviço removido!' });
    } catch (err) {
      next(err);
    }
  }

  // OperationStates endpoints
  async fetchOperationStates(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const cacheKey = `${tenantId}:assets:operation-states`;
      const cachedData = cache.get(cacheKey);
      if (cachedData) {
        return res.status(200).json({ success: true, data: cachedData });
      }

      const data = await prisma.operationState.findMany({
        where: { tenantId },
        orderBy: { name: 'asc' }
      });
      cache.set(cacheKey, data, 900); // 15 minutes TTL

      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async addOperationState(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const { id, name } = req.body;
      if (!name) {
        return res.status(400).json({ success: false, message: 'Nome do estado de operação é obrigatório.' });
      }
      const existing = await prisma.operationState.findFirst({
        where: { name, tenantId }
      });
      if (existing) {
        return res.status(400).json({ success: false, message: 'Estado de operação já cadastrado.' });
      }
      const opState = await prisma.operationState.create({
        data: { id: id || undefined, name, tenantId }
      });
      cache.del(`${tenantId}:assets:operation-states`);
      res.status(201).json({ success: true, data: opState });
    } catch (err) {
      next(err);
    }
  }

  async deleteOperationState(req, res, next) {
    try {
      const { id } = req.params;
      const tenantId = req.user.tenantId;
      const stateObj = await prisma.operationState.findFirst({
        where: { id, tenantId }
      });
      if (!stateObj) {
        return res.status(404).json({ success: false, message: 'Estado de operação não encontrado.' });
      }
      await prisma.operationState.deleteMany({
        where: { id, tenantId }
      });
      cache.del(`${tenantId}:assets:operation-states`);
      res.status(200).json({ success: true, message: 'Estado de operação removido!' });
    } catch (err) {
      next(err);
    }
  }

  async importAssets(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const importedData = req.body;

      if (!Array.isArray(importedData)) {
        return res.status(400).json({
          success: false,
          message: 'O formato do arquivo JSON deve ser um array de Áreas.'
        });
      }

      let areasAdded = 0;
      let equipmentsAdded = 0;
      let activitiesAdded = 0;
      let serviceTypesCreated = 0;
      let operationStatesCreated = 0;
      let lubricantsCreated = 0;
      let methodsCreated = 0;

      // Date parsing helper: convert "dd/mm/yyyy" to "yyyy-mm-dd"
      const parseDateToISO = (dateStr) => {
        if (!dateStr) return '';
        const parts = dateStr.split('/');
        if (parts.length === 3) {
          const day = parts[0].padStart(2, '0');
          const month = parts[1].padStart(2, '0');
          const year = parts[2];
          return `${year}-${month}-${day}`;
        }
        return dateStr;
      };

      // ServiceType mapping helper
      const resolveServiceType = async (typeName) => {
        if (!typeName) return 'LUBRIFICACAO';
        const norm = typeName.trim().toUpperCase();
        if (norm === 'LUBRIFICAÇÃO' || norm === 'LUBRIFICACAO') return 'LUBRIFICACAO';
        if (norm === 'TROCA' || norm === 'TROCA DE ÓLEO' || norm === 'TROCA DE OLEO') return 'TROCA';
        if (norm === 'CHECAGEM' || norm === 'CHECAGEM DE NÍVEL' || norm === 'CHECAGEM DE NIVEL' || norm.includes('NÍVEL') || norm.includes('NIVEL')) return 'CHECAGEM';
        if (norm === 'LIMPEZA') return 'LIMPEZA';

        // Check dynamic table
        const existing = await prisma.serviceType.findFirst({
          where: { name: typeName.trim(), tenantId }
        });
        if (existing) return existing.id;

        const created = await prisma.serviceType.create({
          data: { name: typeName.trim(), tenantId }
        });
        serviceTypesCreated++;
        return created.id;
      };

      // OperationState mapping helper
      const resolveOperationState = async (stateName) => {
        if (!stateName) return 'EM_OPERACAO';
        const norm = stateName.trim().toUpperCase();
        if (norm === 'EM_OPERACAO' || norm === 'EM OPERAÇÃO' || norm === 'EM OPERACAO' || norm === 'EQUIPAMENTO EM OPERAÇÃO' || norm === 'EQUIPAMENTO EM OPERACAO') return 'EM_OPERACAO';
        if (norm === 'PARADO' || norm === 'EQUIPAMENTO PARADO') return 'PARADO';
        if (norm === 'QUALQUER' || norm === 'QUALQUER ESTADO') return 'QUALQUER';

        // Check dynamic table
        const existing = await prisma.operationState.findFirst({
          where: { name: stateName.trim(), tenantId }
        });
        if (existing) return existing.id;

        const created = await prisma.operationState.create({
          data: { name: stateName.trim(), tenantId }
        });
        operationStatesCreated++;
        return created.id;
      };

      // Lubricant mapping helper
      const resolveLubricant = async (lubeName) => {
        if (!lubeName) return 'Nenhum';
        const existing = await prisma.lubricant.findFirst({
          where: { name: lubeName.trim(), tenantId, isDeleted: false }
        });
        if (existing) return existing.id;

        const created = await prisma.lubricant.create({
          data: {
            name: lubeName.trim(),
            type: 'GREASE',
            manufacturer: 'Importado',
            tenantId,
            pricePerUnit: 0,
            wastePricePerLiter: 0
          }
        });
        lubricantsCreated++;
        return created.id;
      };

      // LubricationSystem mapping helper
      const resolveMethod = async (methodName) => {
        if (!methodName) return '';
        const existing = await prisma.lubricationSystem.findFirst({
          where: { description: methodName.trim(), tenantId }
        });
        if (existing) return existing.description;

        await prisma.lubricationSystem.create({
          data: {
            description: methodName.trim(),
            tenantId
          }
        });
        methodsCreated++;
        return methodName.trim();
      };

      // Process activities list
      const processActivities = async (activities, parentEquipmentId) => {
        if (!Array.isArray(activities)) return;
        for (const act of activities) {
          const actName = act.NOME || 'Atividade Sem Nome';

          const serviceType = await resolveServiceType(act.TIPO_ATIVIDADE);

          // Check if activity with same name AND serviceType already exists under this equipment
          const existingPoint = await prisma.lubricationPoint.findFirst({
            where: { name: actName, serviceType, equipmentId: parentEquipmentId, tenantId, isDeleted: false }
          });

          if (existingPoint) {
            continue;
          }
          const operationState = await resolveOperationState(act.ESTADO_OPERACAO);
          const lubricantId = await resolveLubricant(act.LUBRIFICANTE);
          const lubricationMethod = await resolveMethod(act.METODO_LUB);

          const parsedStartDate = parseDateToISO(act.DATA_PRIMEIRA_ATIVIDADE);

          // Calculate duration string from HOUR and MIN if DURACAO is not format "hh:mm"
          let durationStr = act.DURACAO || '';
          if (!durationStr || !durationStr.includes(':')) {
            const h = act.DURACAO_HORA !== undefined ? parseInt(act.DURACAO_HORA, 10) : 0;
            const m = act.DURACAO_MIN !== undefined ? parseInt(act.DURACAO_MIN, 10) : 15;
            durationStr = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
          }

          const resolveQuantity = (item) => {
            const keys = ['QTD', 'QUANTIDADE', 'qtd', 'quantidade', 'Qtd', 'Quantidade', 'quantity', 'QUANTITY'];
            for (const key of keys) {
              if (item[key] !== undefined && item[key] !== null) {
                return String(item[key]);
              }
            }
            return '0';
          };

          await assetService.createLubricationPoint(parentEquipmentId, {
            name: actName,
            lubricantId,
            quantity: resolveQuantity(act),
            quantityUnit: act.TIPO_QTD || 'g',
            frequencyDays: act.FREQUENCIA !== undefined ? String(act.FREQUENCIA) : '30',
            serviceType,
            numPoints: act.NUM_PONTOS !== undefined ? String(act.NUM_PONTOS) : '1',
            duration: durationStr,
            startDate: parsedStartDate,
            operationState,
            lubricationMethod,
          }, true);

          activitiesAdded++;
        }
      };

      // Recursive function to process Items (Equipments)
      const processItems = async (items, areaId, parentId = null) => {
        if (!Array.isArray(items)) return;
        for (const item of items) {
          const itemName = item.NOME;
          if (!itemName) continue;

          // Check if equipment already exists in this area/parent
          let equipment = await prisma.equipment.findFirst({
            where: {
              name: itemName,
              areaId,
              parentId,
              tenantId,
              isDeleted: false
            }
          });

          if (!equipment) {
            equipment = await assetService.createEquipment(parentId || areaId, itemName, item.TAG || null, true, tenantId);
            equipmentsAdded++;
          }

          // Process activities for this equipment
          if (item.ATIVIDADES) {
            await processActivities(item.ATIVIDADES, equipment.id);
          }

          // Recursively process child items
          if (item.ITENS) {
            await processItems(item.ITENS, areaId, equipment.id);
          }
        }
      };

      // Process root level Areas
      for (const areaData of importedData) {
        const areaName = areaData.NOME;
        if (!areaName) continue;

        // Check if area already exists
        let area = await prisma.area.findFirst({
          where: { name: areaName, tenantId, isDeleted: false }
        });

        if (!area) {
          area = await assetService.createArea(tenantId, areaName, true);
          areasAdded++;
        }

        // Process activities at Area level if any (attaching to a "Geral" equipment under the Area)
        if (areaData.ATIVIDADES && areaData.ATIVIDADES.length > 0) {
          const generalEquipName = `Geral - ${areaName}`;
          let generalEquip = await prisma.equipment.findFirst({
            where: { name: generalEquipName, areaId: area.id, parentId: null, tenantId, isDeleted: false }
          });
          if (!generalEquip) {
            generalEquip = await assetService.createEquipment(area.id, generalEquipName, null, true, tenantId);
            equipmentsAdded++;
          }
          await processActivities(areaData.ATIVIDADES, generalEquip.id);
        }

        // Process items under Area
        if (areaData.ITENS) {
          await processItems(areaData.ITENS, area.id);
        }
      }

      // Create exactly 1 consolidated notification for the entire import process
      await prisma.notification.create({
        data: {
          tenantId,
          title: 'Importação de Ativos Concluída',
          message: `Sua importação foi processada com sucesso: ${areasAdded} área(s), ${equipmentsAdded} equipamento(s) e ${activitiesAdded} atividade(s) de lubrificação cadastradas.`,
          type: 'ASSETS'
        }
      }).catch(err => console.error('Erro ao gerar notificação consolidada de importação:', err));

      // Invalidate asset tree, routing points, and lubricants caches
      invalidateAssetCache(tenantId);
      cache.del(`${tenantId}:assets:lubricants`);

      res.status(200).json({
        success: true,
        stats: {
          areasAdded,
          equipmentsAdded,
          activitiesAdded,
          serviceTypesCreated,
          operationStatesCreated,
          lubricantsCreated,
          methodsCreated
        }
      });
    } catch (err) {
      next(err);
    }
  }
}

module.exports = new AssetController();
