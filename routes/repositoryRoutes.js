const express = require('express');
const router = express.Router();
const authHandler = require('../middlewares/authHandler');
const repositoryController = require('../controllers/repositoryController');

router.get('/', authHandler, repositoryController.listDocuments);
router.post('/', authHandler, repositoryController.createDocument);
router.delete('/:id', authHandler, repositoryController.deleteDocument);

// Folder routes
router.get('/folders', authHandler, repositoryController.listFolders);
router.post('/folders', authHandler, repositoryController.createFolder);
router.put('/folders/:id', authHandler, repositoryController.renameFolder);
router.delete('/folders/:id', authHandler, repositoryController.deleteFolder);

// Document View Log routes
router.post('/:id/view', authHandler, repositoryController.recordView);
router.get('/:id/views', authHandler, repositoryController.getViewLogs);

module.exports = router;
