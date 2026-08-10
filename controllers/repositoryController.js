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
      const { title, description, category, fileData, fileName, folderId } = req.body;
      const tenantId = req.user.tenantId;
      const companyId = req.user.companyId;

      const doc = await repositoryService.createDocument({
        title,
        description,
        category,
        fileData,
        fileName,
        folderId,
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

  // Folder Endpoints
  async listFolders(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const folders = await repositoryService.getFolders(tenantId);
      res.status(200).json({
        success: true,
        data: folders
      });
    } catch (err) {
      next(err);
    }
  }

  async createFolder(req, res, next) {
    try {
      const { name, parentId } = req.body;
      const tenantId = req.user.tenantId;

      const folder = await repositoryService.createFolder({
        name,
        parentId,
        tenantId,
        user: req.user
      });

      res.status(201).json({
        success: true,
        message: 'Pasta criada com sucesso!',
        data: folder
      });
    } catch (err) {
      next(err);
    }
  }

  async renameFolder(req, res, next) {
    try {
      const { id } = req.params;
      const { name } = req.body;
      const tenantId = req.user.tenantId;

      const updated = await repositoryService.renameFolder(id, name, tenantId);

      res.status(200).json({
        success: true,
        message: 'Pasta renomeada com sucesso.',
        data: updated
      });
    } catch (err) {
      next(err);
    }
  }

  async deleteFolder(req, res, next) {
    try {
      const { id } = req.params;
      const tenantId = req.user.tenantId;

      await repositoryService.deleteFolder(id, tenantId);

      res.status(200).json({
        success: true,
        message: 'Pasta excluída com sucesso.'
      });
    } catch (err) {
      next(err);
    }
  }

  // View Log Endpoints
  async recordView(req, res, next) {
    try {
      const { id } = req.params;
      const tenantId = req.user.tenantId;

      const viewLog = await repositoryService.recordDocumentView({
        documentId: id,
        user: req.user,
        tenantId
      });

      res.status(200).json({
        success: true,
        data: viewLog
      });
    } catch (err) {
      next(err);
    }
  }

  async getViewLogs(req, res, next) {
    try {
      const { id } = req.params;
      const tenantId = req.user.tenantId;

      const logs = await repositoryService.getDocumentViewLogs(id, tenantId);

      res.status(200).json({
        success: true,
        data: logs
      });
    } catch (err) {
      next(err);
    }
  }
}

module.exports = new RepositoryController();
