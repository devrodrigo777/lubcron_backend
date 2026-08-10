const { prisma } = require('../config/db');
const { saveBase64Document } = require('../utils/uploadHelper');
const fs = require('fs');
const path = require('path');

class RepositoryService {
  // Folder Operations
  async getFolders(tenantId) {
    try {
      return await prisma.repositoryFolder.findMany({
        where: { tenantId },
        orderBy: { name: 'asc' }
      });
    } catch (err) {
      console.warn('[RepositoryService] Error fetching folders, returning empty list:', err.message);
      return [];
    }
  }

  async createFolder({ name, parentId, tenantId, user }) {
    if (!name || !name.trim()) {
      throw new Error('O nome da pasta é obrigatório.');
    }

    try {
      return await prisma.repositoryFolder.create({
        data: {
          name: name.trim(),
          parentId: parentId || null,
          tenantId,
          createdBy: user.name || user.username || user.email || 'Usuário'
        }
      });
    } catch (err) {
      console.error('[RepositoryService] Error creating folder:', err.message);
      throw new Error('Falha ao criar pasta: ' + err.message);
    }
  }

  async renameFolder(id, name, tenantId) {
    if (!name || !name.trim()) {
      throw new Error('O novo nome da pasta é obrigatório.');
    }

    const folder = await prisma.repositoryFolder.findFirst({
      where: { id, tenantId }
    });

    if (!folder) {
      throw new Error('Pasta não encontrada.');
    }

    return await prisma.repositoryFolder.update({
      where: { id },
      data: { name: name.trim() }
    });
  }

  async deleteFolder(id, tenantId) {
    const folder = await prisma.repositoryFolder.findFirst({
      where: { id, tenantId }
    });

    if (!folder) {
      throw new Error('Pasta não encontrada ou sem permissão para exclusão.');
    }

    return await prisma.repositoryFolder.delete({
      where: { id }
    });
  }

  // View Log Operations
  async recordDocumentView({ documentId, user, tenantId }) {
    try {
      return await prisma.repositoryDocumentView.create({
        data: {
          documentId,
          userId: user ? (user.id || '') : '',
          userName: user ? (user.name || user.username || 'Usuário') : 'Usuário',
          userEmail: user ? (user.email || '') : '',
          userRole: user ? (user.role || 'TECHNICIAN') : 'TECHNICIAN',
          tenantId
        }
      });
    } catch (err) {
      console.warn('[RepositoryService] Could not record document view log:', err.message);
      return null;
    }
  }

  async getDocumentViewLogs(documentId, tenantId) {
    try {
      return await prisma.repositoryDocumentView.findMany({
        where: { documentId, tenantId },
        orderBy: { viewedAt: 'desc' }
      });
    } catch (err) {
      console.warn('[RepositoryService] Could not fetch document view logs:', err.message);
      return [];
    }
  }

  // Document Operations
  async getDocuments(tenantId) {
    try {
      return await prisma.repositoryDocument.findMany({
        where: { tenantId },
        include: {
          _count: {
            select: { views: true }
          }
        },
        orderBy: { createdAt: 'desc' }
      });
    } catch (err) {
      // Fallback if _count or relation is missing in legacy schema
      return await prisma.repositoryDocument.findMany({
        where: { tenantId },
        orderBy: { createdAt: 'desc' }
      });
    }
  }

  async createDocument({ title, description, category, fileData, fileName, folderId, tenantId, user, companyId }) {
    if (!title || !fileData) {
      throw new Error('Título e arquivo do documento são obrigatórios.');
    }

    const { fileUrl, fileSize, mimeType } = await saveBase64Document(
      fileData,
      companyId || tenantId,
      fileName || 'document.pdf'
    );

    const docData = {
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
    };

    if (folderId) {
      docData.folderId = folderId;
    }

    const doc = await prisma.repositoryDocument.create({
      data: docData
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
