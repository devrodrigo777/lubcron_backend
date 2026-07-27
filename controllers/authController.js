const authService = require('../services/authService');

class AuthController {
  /**
   * Logs in a technician or auto-registers them if they don't exist yet (for seamless cPanel setups).
   */
  async login(req, res, next) {
    try {
      const { email, password, companyId } = req.body;
      if (!email) {
        return res.status(400).json({
          success: false,
          message: 'O campo de email é obrigatório para autenticação.'
        });
      }

      const session = await authService.loginTechnician(email, password, companyId);

      // Set secure httpOnly cookie with JWT token
      const isProduction = process.env.NODE_ENV === 'production';
      res.cookie('token', session.token, {
        httpOnly: true,
        secure: isProduction,
        sameSite: 'lax',
        maxAge: 24 * 60 * 60 * 1000 // 24 hours
      });

      // Log access
      try {
        const ip = req.headers['x-forwarded-for'] || req.ip || req.socket.remoteAddress || '127.0.0.1';
        const accessLogService = require('../services/accessLogService');
        await accessLogService.recordAccess(
          ip,
          session.user.email,
          session.user.name,
          session.user.tenantName || 'Lubcron Client'
        );
      } catch (logErr) {
        console.error('Erro ao registrar log de acesso de login:', logErr);
      }

      res.status(200).json({
        success: true,
        message: 'Autenticação realizada com sucesso!',
        data: session
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Safe fetch details for logged user account profiles.
   */
  async profile(req, res, next) {
    try {
      // req.user is attached inside authHandler.js
      if (!req.user) {
        return res.status(401).json({
          success: false,
          message: 'Usuário não autenticado.'
        });
      }

      const userProfile = await authService.getProfile(req.user.id);
      res.status(200).json({
        success: true,
        profile: userProfile
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Safe fetching of all users belonging to the logged-in user's company (Tenant Isolation).
   */
  async getCompanyUsers(req, res, next) {
    try {
      if (!req.user) {
        return res.status(401).json({
          success: false,
          message: 'Sessão encerrada ou usuário não autenticado.'
        });
      }

      const users = await authService.getUsersByTenant(req.user.tenantId);
      res.status(200).json({
        success: true,
        data: users
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Safe fetching of performance statistics and paginated track activities for a technician.
   */
  async getTechnicianMetrics(req, res, next) {
    try {
      if (!req.user) {
        return res.status(401).json({
          success: false,
          message: 'Sessão encerrada ou usuário não autenticado.'
        });
      }

      const userId = req.params.userId;
      const page = parseInt(req.query.page) || 1;
      const limit = parseInt(req.query.limit) || 10;

      const payload = await authService.getTechnicianMetricsAndHistory(
        userId,
        req.user.tenantId,
        page,
        limit
      );

      res.status(200).json({
        success: true,
        data: payload
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Updates standard routing item access for a specific technician user.
   */
  async updateAllowedAssets(req, res, next) {
    try {
      if (!req.user) {
        return res.status(401).json({
          success: false,
          message: 'Sessão encerrada ou usuário não autenticado.'
        });
      }

      // Check if user is ADMIN or SUPER
      if (req.user.role !== 'ADMIN' && req.user.role !== 'SUPER') {
        return res.status(403).json({
          success: false,
          message: 'Acesso negado. Apenas administradores podem gerenciar o acesso de rotas.'
        });
      }

      const { userId } = req.params;
      const { allowedAssets } = req.body; // Comma-separated IDs string

      const user = await authService.updateUserAllowedAssets(
        req.user.tenantId,
        userId,
        allowedAssets
      );

      res.status(200).json({
        success: true,
        message: 'Acesso de rotas do técnico atualizado com sucesso!',
        data: {
          id: user.id,
          name: user.name,
          email: user.email,
          allowedAssets: user.allowedAssets
        }
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Heartbeat to keep session alive and retrieve remaining session duration.
   */
  async heartbeat(req, res, next) {
    try {
      if (!req.user || !req.user.token) {
        return res.status(401).json({ success: false, message: 'Usuário não autenticado.' });
      }

      const sessionStore = require('../utils/sessionStore');
      const token = req.user.token;
      const session = global.activeSessions.get(token);

      if (!session) {
        return res.status(401).json({ success: false, message: 'Sessão inexistente ou expirada no backend.' });
      }

      const elapsedMs = Date.now() - session.lastActive;
      const timeoutMs = session.sessionTimeoutMinutes * 60 * 1000;
      const remainingSeconds = Math.max(0, Math.ceil((timeoutMs - elapsedMs) / 1000));

      res.status(200).json({
        success: true,
        sessionTimeoutMinutes: session.sessionTimeoutMinutes,
        elapsedMinutes: parseFloat((elapsedMs / 1000 / 60).toFixed(2)),
        remainingSeconds
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Logs out user, invalidates session in DB and clears httpOnly cookie.
   */
  async logout(req, res, next) {
    try {
      if (req.user && req.user.token) {
        const sessionStore = require('../utils/sessionStore');
        await sessionStore.removeSession(req.user.token);
      }

      const isProduction = process.env.NODE_ENV === 'production';
      res.clearCookie('token', {
        httpOnly: true,
        sameSite: 'lax',
        secure: isProduction
      });

      res.status(200).json({
        success: true,
        message: 'Logout realizado com sucesso!'
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Manually renews/extends active session.
   */
  async refreshSession(req, res, next) {
    try {
      if (!req.user || !req.user.token) {
        return res.status(401).json({ success: false, message: 'Usuário não autenticado.' });
      }

      const sessionStore = require('../utils/sessionStore');
      const renewed = sessionStore.renewSession(req.user.token);

      if (!renewed) {
        return res.status(401).json({ success: false, message: 'Sessão não localizada para renovação.' });
      }

      const isProduction = process.env.NODE_ENV === 'production';
      res.cookie('token', req.user.token, {
        httpOnly: true,
        secure: isProduction,
        sameSite: 'lax',
        maxAge: 24 * 60 * 60 * 1000
      });

      res.status(200).json({
        success: true,
        message: 'Sessão renovada com sucesso!'
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Saves the session timeout config to the persistent backend storage.
   */
  async saveSessionTimeout(req, res, next) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Usuário não autenticado.' });
      }

      const { minutes } = req.body;
      if (!minutes || (minutes !== 15 && minutes !== 240)) {
        return res.status(400).json({ success: false, message: 'Tempo limite inválido. Deve ser de 15 minutos ou 4 horas (240 minutos).' });
      }

      const sessionStore = require('../utils/sessionStore');
      await sessionStore.setSessionTimeout(req.user.id, minutes);

      res.status(200).json({
        success: true,
        message: 'Configuração de tempo-limite de sessão salva no backend!',
        sessionTimeoutMinutes: minutes
      });
    } catch (err) {
      next(err);
    }
  }
}

module.exports = new AuthController();
