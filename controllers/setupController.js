const databaseSetupService = require('../services/databaseSetupService');

class SetupController {
  /**
   * Health and status indicator endpoint.
   */
  async getHealth(req, res, next) {
    try {
      res.status(200).json({
        success: true,
        message: 'Lubcron API ativa, saudável e operando perfeitamente.',
        timestamp: new Date().toISOString()
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Safe seed database execution tool.
   */
  async runDatabaseSeed(req, res, next) {

    // Only ADMIN user role allowed
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ success: false, message: 'Acesso negado.' });
    }

    try {
      const results = await databaseSetupService.seedInitialTenantAndAssetTree();
      res.status(200).json({
        success: true,
        message: 'Dados e parametrizações iniciais carregados no banco PostgreSQL!',
        data: results
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Complete database clean resets (safe testing support).
   */
  async resetDatabase(req, res, next) {

    // Only ADMIN user role allowed
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ success: false, message: 'Acesso negado.' });
    }

    try {
      const results = await databaseSetupService.cleanDatabaseSchema();
      res.status(200).json({
        success: true,
        message: 'Sua base de dados relacional foi completamente limpa.',
        details: results
      });
    } catch (err) {
      next(err);
    }
  }
}

module.exports = new SetupController();
