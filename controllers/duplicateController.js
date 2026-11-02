const duplicateService = require('../services/duplicateService');

class DuplicateController {
  /**
   * Retrieves duplicate executions, delays/actions and scheduled tasks
   */
  async getDuplicates(req, res, next) {
    try {
      if (req.user?.role !== 'SUPER' && req.user?.companyId !== 'admin') {
        return res.status(403).json({
          success: false,
          message: 'Acesso negado. Apenas administradores globais podem auditar registros duplicados.'
        });
      }

      const { tenantId, startDate, endDate, category, search } = req.query;
      const result = await duplicateService.findDuplicates({
        tenantId,
        startDate,
        endDate,
        category,
        search
      });

      res.status(200).json({
        success: true,
        data: result
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Deletes an individual duplicate record
   */
  async deleteDuplicate(req, res, next) {
    try {
      if (req.user?.role !== 'SUPER' && req.user?.companyId !== 'admin') {
        return res.status(403).json({
          success: false,
          message: 'Acesso negado. Apenas administradores globais podem excluir registros duplicados.'
        });
      }

      const { type, id } = req.params;
      const result = await duplicateService.deleteDuplicateRecord(type, id);

      res.status(200).json({
        success: true,
        ...result
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Batch cleans duplicate records
   */
  async cleanBatch(req, res, next) {
    try {
      if (req.user?.role !== 'SUPER' && req.user?.companyId !== 'admin') {
        return res.status(403).json({
          success: false,
          message: 'Acesso negado. Apenas administradores globais podem executar limpeza de duplicidades.'
        });
      }

      const { tenantId, startDate, endDate, category, specificIds, autoClean } = req.body;
      const result = await duplicateService.cleanDuplicateBatch({
        tenantId,
        startDate,
        endDate,
        category,
        specificIds,
        autoClean
      });

      res.status(200).json({
        success: true,
        message: 'Limpeza de registros duplicados concluída com sucesso!',
        data: result
      });
    } catch (err) {
      next(err);
    }
  }
}

module.exports = new DuplicateController();
