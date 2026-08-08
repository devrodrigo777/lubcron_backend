const { prisma } = require('../config/db');
const { saveBase64Document } = require('../utils/uploadHelper');
const fs = require('fs');
const path = require('path');

class RepositoryService {
  async getDocuments(tenantId) {
    return await prisma.repositoryDocument.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'desc' }
    });
  }

  async createDocument({ title, description, category, fileData, fileName, tenantId, user, companyId }) {
    if (!title || !fileData) {
      throw new Error('Título e arquivo do documento são obrigatórios.');
    }

    const { fileUrl, fileSize, mimeType } = await saveBase64Document(
      fileData,
      companyId || tenantId,
      fileName || 'document.pdf'
    );

    const doc = await prisma.repositoryDocument.create({
      data: {
        title: title.trim(),
        description: description ? description.trim() : '',
        category: category || 'MANUAL',
        fileUrl,
        fileName: fileName || 'document.pdf',
        fileSize: fileSize || 0,
        mimeType: mimeType || 'application/pdf',
        uploadedBy: user.name || user.username || user.email || 'Usuário',
        uploaderRole: user.role || 'ADMIN',
        tenantId
      }
    });

    return doc;
  }

  async deleteDocument(id, tenantId) {
    const doc = await prisma.repositoryDocument.findFirst({
      where: { id, tenantId }
    });

    if (!doc) {
      throw new Error('Documento não encontrado ou sem permissão para exclusão.');
    }

    // Try deleting file from disk
    try {
      if (doc.fileUrl && doc.fileUrl.startsWith('/uploads/')) {
        const fullPath = path.join(__dirname, '..', doc.fileUrl);
        if (fs.existsSync(fullPath)) {
          fs.unlinkSync(fullPath);
        }
      }
    } catch (e) {
      console.warn('[RepositoryService] Could not remove physical file:', e.message);
    }

    await prisma.repositoryDocument.delete({
      where: { id }
    });

    return true;
  }
}

module.exports = new RepositoryService();
