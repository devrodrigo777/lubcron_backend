const companyService = require('../services/companyService');

class CompanyController {
  /**
   * Registers a brand new corporate tenant and generates its master admin user.
   */
  async create(req, res, next) {
    try {
      // Security role check
      if (req.user?.role !== 'SUPER') {
        return res.status(403).json({
          success: false,
          message: 'Acesso negado. Apenas super-administradores do software podem criar empresas.'
        });
      }

      const { name, companyId, password } = req.body;
      const result = await companyService.createTenantWithAdmin(name, companyId, password);

      res.status(210).json({
        success: true,
        message: 'Nova empresa e administrador gerenciador provisionados com sucesso!',
        data: result
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Lists all existing tenants for the master dashboard view.
   */
  async list(req, res, next) {
    try {
      // Security role check
      if (req.user?.role !== 'SUPER') {
        return res.status(403).json({
          success: false,
          message: 'Acesso negado. Apenas super-administradores do software podem visualizar a lista de empresas.'
        });
      }

      // Record access log for accessing global admin panel
      try {
        const ip = req.headers['x-forwarded-for'] || req.ip || req.socket.remoteAddress || '127.0.0.1';
        const accessLogService = require('../services/accessLogService');
        await accessLogService.recordAccess(
          ip,
          req.user.email,
          req.user.name,
          'Sistema Admin (Painel Global)'
        );
      } catch (logErr) {
        console.error('Erro ao registrar log de acesso ao painel global:', logErr);
      }

      const tenants = await companyService.getTenantsList();
      res.status(200).json({
        success: true,
        count: tenants.length,
        data: tenants
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Updates an existing corporate tenant.
   */
  async update(req, res, next) {
    try {
      if (req.user?.role !== 'SUPER') {
        return res.status(403).json({
          success: false,
          message: 'Acesso negado. Apenas super-administradores do software podem editar empresas.'
        });
      }

      const { id } = req.params;
      const { name, companyId, notificationRules, shiftScheduleOnExecution, operatingDays, tolerancePolicy } = req.body;
      const result = await companyService.updateTenant(id, { name, companyId, notificationRules, shiftScheduleOnExecution, operatingDays, tolerancePolicy });

      res.status(200).json({
        success: true,
        message: 'Empresa atualizada com sucesso!',
        data: result
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Deletes a tenant from the platform.
   */
  async remove(req, res, next) {
    try {
      // Security role check
      if (req.user?.role !== 'SUPER') {
        return res.status(403).json({
          success: false,
          message: 'Acesso negado. Apenas super-administradores do software podem deletar empresas.'
        });
      }

      const { id } = req.params;
      if (!id) {
        return res.status(400).json({
          success: false,
          message: 'Parâmetro ID da empresa é obrigatório na rota.'
        });
      }

      await companyService.deleteTenant(id);
      res.status(200).json({
        success: true,
        message: 'Empresa e todos os seus dados associados foram deletados.'
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Retrieves all users associated with the requested company client.
   */
  async listUsers(req, res, next) {
    try {
      if (req.user?.role !== 'SUPER') {
        return res.status(403).json({ success: false, message: 'Acesso negado.' });
      }

      const { id } = req.params; // tenantId
      const users = await companyService.getUsersByTenant(id);

      res.status(200).json({
        success: true,
        data: users
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Registers a brand new operational/administrative user inside an isolated company client.
   */
  async createUser(req, res, next) {
    try {
      if (req.user?.role !== 'SUPER') {
        return res.status(403).json({ success: false, message: 'Acesso negado.' });
      }

      const { id } = req.params; // tenantId
      const user = await companyService.createTenantUser(id, req.body);

      res.status(201).json({
        success: true,
        data: {
          id: user.id,
          email: user.email,
          username: user.username,
          name: user.name,
          role: user.role,
          permissions: user.permissions,
          createdAt: user.createdAt,
          updatedAt: user.updatedAt
        }
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Modifies an existing operational/administrative company client user (e.g. changing passwords/scopes).
   */
  async updateUser(req, res, next) {
    try {
      const { id, userId } = req.params;
      
      let payloadToUse = req.body;
      const isSuper = req.user?.role === 'SUPER';

      if (!isSuper) {
        // Must be updating their own profile
        if (!req.user || req.user.id !== userId) {
          return res.status(403).json({
            success: false,
            message: 'Acesso negado. Você só pode alterar o seu próprio perfil.'
          });
        }
        
        // Ensure tenantId isolation matches
        if (req.user.tenantId !== id) {
          return res.status(403).json({
            success: false,
            message: 'Acesso negado. Inconsistência de empresa na requisição.'
          });
        }

        // Restrict to only allowing display name and password updates. Ignore all other fields from payload.
        payloadToUse = {};
        if (req.body.name !== undefined) {
          payloadToUse.name = req.body.name;
        }
        if (req.body.password !== undefined && req.body.password !== '') {
          payloadToUse.password = req.body.password;
        }
      }

      const user = await companyService.updateTenantUser(id, userId, payloadToUse);

      // Record access log for updating user
      try {
        const ip = req.headers['x-forwarded-for'] || req.ip || req.socket.remoteAddress || '127.0.0.1';
        const accessLogService = require('../services/accessLogService');
        await accessLogService.recordAccess(
          ip,
          req.user.email,
          req.user.name,
          isSuper 
            ? `Atualizou usuário: ${user.name} (${user.email}) - Painel Global`
            : `Atualizou seu próprio perfil de usuário (${user.name})`
        );
      } catch (logErr) {
        console.error('Erro ao registrar log de atualização de usuário:', logErr);
      }

      res.status(200).json({
        success: true,
        data: {
          id: user.id,
          email: user.email,
          username: user.username,
          name: user.name,
          role: user.role,
          permissions: user.permissions,
          createdAt: user.createdAt,
          updatedAt: user.updatedAt
        }
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Safe removal/revocation of corporate user profiles.
   */
  async deleteUser(req, res, next) {
    try {
      if (req.user?.role !== 'SUPER') {
        return res.status(403).json({ success: false, message: 'Acesso negado.' });
      }

      const { id, userId } = req.params;
      await companyService.deleteTenantUser(id, userId);

      res.status(200).json({
        success: true,
        message: 'Usuário excluído com sucesso.'
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Retrieves log histories of all logins and panel accesses.
   */
  async getAccessLogs(req, res, next) {
    try {
      if (req.user?.role !== 'SUPER') {
        return res.status(403).json({ success: false, message: 'Acesso negado. Ação restrita a Super Admins.' });
      }

      const page = parseInt(req.query.page || '1', 10);
      const limit = parseInt(req.query.limit || '10', 10);
      const search = req.query.search || '';

      const accessLogService = require('../services/accessLogService');
      const result = await accessLogService.getAccessLogsPaginated({ page, limit, search });

      res.status(200).json({
        success: true,
        ...result
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Retrieves log timeline for CRON executions.
   */
  async getCronLogs(req, res, next) {
    try {
      if (req.user?.role !== 'SUPER') {
        return res.status(403).json({ success: false, message: 'Acesso negado. Ação restrita a Super Admins.' });
      }
      const { getCronLogs } = require('../utils/cronLogger');
      const logs = getCronLogs();
      res.status(200).json({
        success: true,
        data: logs
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Manual trigger / execution of daily cron consolidation, shift summary, or morning technical planning.
   */
  async runCronOnDemand(req, res, next) {
    try {
      if (req.user?.role !== 'SUPER' && req.user?.role !== 'ADMIN') {
        return res.status(403).json({ success: false, message: 'Acesso negado. Ação restrita a Administradores.' });
      }
      
      const { type = 'all', tenantId, force = true } = req.body || {};
      const targetTenantId = req.user?.role === 'SUPER' ? (tenantId || null) : req.user.tenantId;

      let customMessage = 'Rotina executada com sucesso!';

      if (type === 'summary' || type === 'all_summaries') {
        const { runDailySummaryCron } = require('../scripts/dailySummaryCron');
        await runDailySummaryCron(targetTenantId, { force: true, mode: 'all' });
        customMessage = 'Resumo Diário (Noite) e Planejamento Técnico (Manhã) disparados com sucesso!';
      } else if (type === 'night_summary') {
        const { runDailySummaryCron } = require('../scripts/dailySummaryCron');
        await runDailySummaryCron(targetTenantId, { force: true, mode: 'night' });
        customMessage = 'Resumo Diário de Turno (19h) disparado com sucesso!';
      } else if (type === 'morning_planning') {
        const { runDailySummaryCron } = require('../scripts/dailySummaryCron');
        await runDailySummaryCron(targetTenantId, { force: true, mode: 'morning' });
        customMessage = 'Alerta de Planejamento Técnico e Baixa Frequência (08h) disparado com sucesso!';
      } else if (type === 'consolidate') {
        const { runDailyCron } = require('../scripts/dailyCron');
        await runDailyCron();
        customMessage = 'Rotina de consolidação de tarefas diárias executada com sucesso!';
      } else {
        // Run full consolidation + hourly summary
        const { runDailyCron } = require('../scripts/dailyCron');
        const { runDailySummaryCron } = require('../scripts/dailySummaryCron');
        await runDailyCron();
        await runDailySummaryCron(targetTenantId, { force: Boolean(force), mode: 'auto' });
        customMessage = 'Rotina de consolidação e resumos diários executada com sucesso!';
      }
      
      const { getCronLogs } = require('../utils/cronLogger');
      const logs = getCronLogs();
      
      res.status(200).json({
        success: true,
        message: customMessage,
        data: logs
      });
    } catch (err) {
      next(err);
    }
  }

  async listDevices(req, res, next) {
    try {
      if (req.user?.role !== 'SUPER') {
        return res.status(403).json({
          success: false,
          message: 'Acesso negado. Apenas super-administradores do software podem visualizar os dispositivos.'
        });
      }

      const { tenantId } = req.query;
      const { prisma } = require('../config/db');

      let whereClause = {};
      if (tenantId) {
        whereClause.tenantId = tenantId;
      }

      const subscriptions = await prisma.pushSubscription.findMany({
        where: whereClause,
        orderBy: { lastActive: 'desc' }
      });

      const users = await prisma.user.findMany({
        select: { id: true, name: true, email: true, username: true, role: true }
      });
      const tenants = await prisma.tenant.findMany({
        select: { id: true, name: true }
      });

      const userMap = new Map(users.map(u => [u.id, u]));
      const tenantMap = new Map(tenants.map(t => [t.id, t]));
      const activeSseClients = global.activeSseClients || [];

      const devices = subscriptions.map(sub => {
        const userObj = sub.userId ? userMap.get(sub.userId) : null;
        const tenantObj = sub.tenantId ? tenantMap.get(sub.tenantId) : null;
        const isOnline = activeSseClients.some(c => c.deviceId === sub.deviceId);

        return {
          id: sub.id,
          endpoint: sub.endpoint,
          hasPush: sub.keys && sub.keys !== '{}',
          userId: sub.userId,
          user: userObj ? {
            id: userObj.id,
            name: userObj.name,
            email: userObj.email,
            username: userObj.username,
            role: userObj.role
          } : null,
          userName: userObj ? userObj.name : 'Desconectado',
          userEmail: userObj ? userObj.email : null,
          userRole: userObj ? userObj.role : null,
          tenantId: sub.tenantId,
          tenant: tenantObj ? {
            id: tenantObj.id,
            name: tenantObj.name
          } : null,
          tenantName: tenantObj ? tenantObj.name : 'Nenhum',
          userAgent: sub.userAgent || 'Desconhecido',
          deviceId: sub.deviceId || 'Desconhecido',
          ipAddress: sub.ipAddress || 'Não Registrado',
          lastActive: sub.lastActive,
          createdAt: sub.createdAt,
          isOnline
        };
      });

      res.status(200).json({
        success: true,
        data: devices
      });
    } catch (err) {
      next(err);
    }
  }

  async logoutDevice(req, res, next) {
    try {
      if (req.user?.role !== 'SUPER') {
        return res.status(403).json({
          success: false,
          message: 'Acesso negado. Apenas super-administradores do software podem deslogar dispositivos.'
        });
      }

      const { id } = req.params;
      const { prisma } = require('../config/db');

      const sub = await prisma.pushSubscription.findUnique({
        where: { id }
      });

      if (!sub) {
        return res.status(404).json({
          success: false,
          message: 'Dispositivo não encontrado.'
        });
      }

      const deviceId = sub.deviceId;
      const userId = sub.userId;

      // Force logout SSE
      const activeSseClients = global.activeSseClients || [];
      const matchingClients = activeSseClients.filter(c => c.deviceId === deviceId);

      if (matchingClients.length > 0) {
        matchingClients.forEach(c => {
          try {
            c.res.write(`data: ${JSON.stringify({ type: 'FORCE_LOGOUT', userId, reason: 'admin_logged_out' })}\n\n`);
          } catch (err) {
            console.error('[Admin SSE Logout Error] Erro ao disparar FORCE_LOGOUT:', err);
          }
        });
      }

      // Sync database
      if (sub.endpoint.startsWith('sse-only-')) {
        await prisma.pushSubscription.delete({
          where: { id }
        });
      } else {
        await prisma.pushSubscription.update({
          where: { id },
          data: {
            userId: null,
            tenantId: null
          }
        });
      }

      res.status(200).json({
        success: true,
        message: 'Dispositivo deslogado e desconectado com sucesso!'
      });
    } catch (err) {
      next(err);
    }
  }

  async testPushDevice(req, res, next) {
    try {
      if (req.user?.role !== 'SUPER') {
        return res.status(403).json({
          success: false,
          message: 'Acesso negado. Apenas super-administradores do software podem enviar notificações de teste.'
        });
      }

      const { id } = req.params;
      const notificationService = require('../services/notificationService');
      await notificationService.sendTestPush(id);

      res.status(200).json({
        success: true,
        message: 'Notificação push de teste enviada com sucesso!'
      });
    } catch (err) {
      res.status(400).json({
        success: false,
        message: err.message || 'Erro ao enviar notificação push de teste.'
      });
    }
  }

  async getTenantConfig(req, res, next) {
    try {
      let tenantId = req.user.tenantId;
      if (req.user?.role === 'SUPER' && req.query.tenantId) {
        tenantId = req.query.tenantId;
      }
      if (!tenantId) {
        return res.status(400).json({ success: false, message: 'Tenant ID não encontrado.' });
      }
      const config = await companyService.getTenantConfig(tenantId);
      res.status(200).json({
        success: true,
        data: config
      });
    } catch (err) {
      next(err);
    }
  }

  async addHoliday(req, res, next) {
    try {
      if (req.user?.role !== 'SUPER') {
        return res.status(403).json({ success: false, message: 'Acesso negado. Apenas super-administradores do software podem adicionar feriados.' });
      }
      const { id } = req.params; // tenantId
      const { date, description } = req.body;
      const holiday = await companyService.addHoliday(id, date, description);
      res.status(201).json({
        success: true,
        message: 'Feriado adicionado com sucesso!',
        data: holiday
      });
    } catch (err) {
      next(err);
    }
  }

  async removeHoliday(req, res, next) {
    try {
      if (req.user?.role !== 'SUPER') {
        return res.status(403).json({ success: false, message: 'Acesso negado. Apenas super-administradores do software podem remover feriados.' });
      }
      const { holidayId } = req.params;
      await companyService.removeHoliday(holidayId);
      res.status(200).json({
        success: true,
        message: 'Feriado removido com sucesso!'
      });
    } catch (err) {
      next(err);
    }
  }

  async listServiceTypes(req, res, next) {
    try {
      if (req.user?.role !== 'SUPER') {
        return res.status(403).json({ success: false, message: 'Acesso negado.' });
      }

      const { id } = req.params; // tenantId
      const { prisma } = require('../config/db');
      const serviceTypes = await prisma.serviceType.findMany({
        where: { tenantId: id },
        orderBy: { name: 'asc' }
      });

      res.status(200).json({
        success: true,
        data: serviceTypes
      });
    } catch (err) {
      next(err);
    }
  }

  async triggerSoftwareUpdate(req, res, next) {
    try {
      if (req.user?.role !== 'SUPER') {
        return res.status(403).json({ success: false, message: 'Acesso negado. Apenas super-administradores do software podem disparar atualizações.' });
      }

      const { version } = req.body;
      if (!version || typeof version !== 'string' || !version.trim()) {
        return res.status(400).json({ success: false, message: 'A versão do software é obrigatória (ex: v2.5.0).' });
      }

      const trimmedVersion = version.trim();
      const { prisma } = require('../config/db');

      let settings = await prisma.systemSettings.upsert({
        where: { id: 'singleton' },
        update: { softwareVersion: trimmedVersion },
        create: { id: 'singleton', appMode: 'PRODUCAO', allowlist: '127.0.0.1,::1', softwareVersion: trimmedVersion }
      });

      // Broadcast SSE update event to ALL connected clients immediately
      const activeSseClients = global.activeSseClients || [];
      let sentCount = 0;
      activeSseClients.forEach(client => {
        try {
          client.res.write(`data: ${JSON.stringify({
            type: 'SOFTWARE_UPDATE',
            version: trimmedVersion,
            timestamp: Date.now()
          })}\n\n`);
          sentCount++;
        } catch (err) {
          console.error('[SSE Software Update Error] Erro ao disparar para cliente:', err);
        }
      });

      console.log(`[Software Update] Nova versão ${trimmedVersion} disparada com sucesso para ${sentCount} cliente(s) SSE ativos.`);

      res.status(200).json({
        success: true,
        message: `Versão ${trimmedVersion} salva e enviada para ${sentCount} dispositivo(s) conectado(s)!`,
        version: trimmedVersion,
        notifiedDevices: sentCount
      });
    } catch (err) {
      next(err);
    }
  }

  async getSystemSettings(req, res, next) {
    try {
      if (req.user?.role !== 'SUPER') {
        return res.status(403).json({ success: false, message: 'Acesso negado. Apenas super-administradores do software.' });
      }
      const { prisma } = require('../config/db');

      let settings = await prisma.systemSettings.findUnique({
        where: { id: 'singleton' }
      });
      if (!settings) {
        settings = await prisma.systemSettings.create({
          data: {
            id: 'singleton',
            appMode: 'PRODUCAO',
            allowlist: '127.0.0.1,::1',
            softwareVersion: 'v2.4.0',
            maintenanceStart: null,
            maintenanceEnd: null
          }
        });
      }
      res.status(200).json({
        success: true,
        data: settings
      });
    } catch (err) {
      console.error('[SystemSettings] Error getting settings:', err.message);
      res.status(200).json({
        success: true,
        data: {
          id: 'singleton',
          appMode: 'PRODUCAO',
          allowlist: '127.0.0.1,::1',
          softwareVersion: 'v2.4.0',
          maintenanceStart: null,
          maintenanceEnd: null
        }
      });
    }
  }

  async updateSystemSettings(req, res, next) {
    try {
      if (req.user?.role !== 'SUPER') {
        return res.status(403).json({ success: false, message: 'Acesso negado.' });
      }
      const { appMode, allowlist, maintenanceStart, maintenanceEnd, softwareVersion } = req.body;
      const { prisma } = require('../config/db');

      const updateData = {
        appMode: appMode || 'PRODUCAO',
        allowlist: allowlist || '127.0.0.1,::1',
        maintenanceStart: maintenanceStart || null,
        maintenanceEnd: maintenanceEnd || null
      };

      if (softwareVersion && typeof softwareVersion === 'string') {
        updateData.softwareVersion = softwareVersion.trim();
      }

      const settings = await prisma.systemSettings.upsert({
        where: { id: 'singleton' },
        update: updateData,
        create: {
          id: 'singleton',
          ...updateData,
          softwareVersion: softwareVersion || 'v2.4.0'
        }
      });
      
      res.status(200).json({
        success: true,
        message: 'Configurações do sistema salvas com sucesso!',
        data: settings
      });
    } catch (err) {
      next(err);
    }
  }

  async getPublicSystemStatus(req, res, next) {
    try {
      const { prisma } = require('../config/db');
      let settings = null;
      try {
        settings = await prisma.systemSettings.findUnique({
          where: { id: 'singleton' }
        });
      } catch (dbErr) {
        console.error('[SystemSettings DB Error] Fallback to defaults:', dbErr.message);
      }

      if (!settings) {
        settings = {
          appMode: 'PRODUCAO',
          allowlist: '127.0.0.1,::1',
          softwareVersion: 'v2.4.0',
          maintenanceStart: null,
          maintenanceEnd: null
        };
      }
      
      const forwarded = req.headers['x-forwarded-for'];
      const clientIp = forwarded ? forwarded.split(',')[0].trim() : (req.socket.remoteAddress || '127.0.0.1');
      
      let ip = clientIp;
      if (ip.startsWith('::ffff:')) {
        ip = ip.substring(7);
      }
      
      const allowedIps = (settings.allowlist || '').split(',').map(item => item.trim());
      const isAllowed = allowedIps.includes(ip) || allowedIps.includes(clientIp);
      
      res.status(200).json({
        success: true,
        appMode: settings.appMode,
        maintenanceStart: settings.maintenanceStart,
        maintenanceEnd: settings.maintenanceEnd,
        softwareVersion: settings.softwareVersion || 'v2.4.0',
        clientIp: clientIp,
        isAllowed: isAllowed
      });
    } catch (err) {
      console.error('[SystemSettings] Error getting public status:', err.message);
      res.status(200).json({
        success: true,
        appMode: 'PRODUCAO',
        maintenanceStart: null,
        maintenanceEnd: null,
        softwareVersion: 'v2.4.0',
        clientIp: '127.0.0.1',
        isAllowed: true
      });
    }
  }

  async getGlobalUpdates(req, res, next) {
    try {
      const updates = await companyService.getGlobalUpdates();
      res.status(200).json({
        success: true,
        count: updates.length,
        data: updates
      });
    } catch (err) {
      next(err);
    }
  }

  async addGlobalUpdate(req, res, next) {
    try {
      if (req.user?.role !== 'SUPER' && req.user?.role !== 'ADMIN') {
        return res.status(403).json({
          success: false,
          message: 'Apenas administradores podem publicar atualizações e melhorias.'
        });
      }
      const { title, content, type } = req.body;
      const author = req.user ? (req.user.name || req.user.email) : 'Administrador Global';
      const created = await companyService.addGlobalUpdate({ title, content, type, author });
      res.status(201).json({
        success: true,
        message: 'Melhoria publicada com sucesso!',
        data: created
      });
    } catch (err) {
      next(err);
    }
  }

  async deleteGlobalUpdate(req, res, next) {
    try {
      if (req.user?.role !== 'SUPER' && req.user?.role !== 'ADMIN') {
        return res.status(403).json({
          success: false,
          message: 'Apenas administradores podem excluir atualizações.'
        });
      }
      const { id } = req.params;
      await companyService.deleteGlobalUpdate(id);
      res.status(200).json({
        success: true,
        message: 'Melhoria removida do histórico.'
      });
    } catch (err) {
      next(err);
    }
  }
}

module.exports = new CompanyController();

