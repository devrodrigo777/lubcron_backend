const repositoryService = require('../services/repositoryService');

class RepositoryController {
  async listDocuments(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const documents = await repositoryService.getDocuments(tenantId);
      res.status(200).json({
        success: true,
        count: documents.length,
        data: documents
      });
    } catch (err) {
      next(err);
    }
  }

  async createDocument(req, res, next) {
    try {
      const { title, description, category, fileData, fileName } = req.body;
      const tenantId = req.user.tenantId;
      const companyId = req.user.companyId;

      const doc = await repositoryService.createDocument({
        title,
        description,
        category,
        fileData,
        fileName,
        tenantId,
        user: req.user,
        companyId
      });

      res.status(201).json({
        success: true,
        message: 'Documento enviado e registrado com sucesso!',
        data: doc
      });
    } catch (err) {
      next(err);
    }
  }

  async deleteDocument(req, res, next) {
    try {
      const { id } = req.params;
      const tenantId = req.user.tenantId;

      await repositoryService.deleteDocument(id, tenantId);

      res.status(200).json({
        success: true,
        message: 'Documento excluído com sucesso.'
      });
    } catch (err) {
      next(err);
    }
  }
}

module.exports = new RepositoryController();
