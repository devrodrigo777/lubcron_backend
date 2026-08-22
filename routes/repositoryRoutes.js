const express = require('express');
const router = express.Router();
const authHandler = require('../middlewares/authHandler');
const { checkPermission } = require('../middlewares/permissionHandler');
const repositoryController = require('../controllers/repositoryController');

router.get('/', authHandler, checkPermission(['repository:view', 'repository']), repositoryController.listDocuments);
router.post('/', authHandler, checkPermission(['repository:upload', 'repository']), repositoryController.createDocument);
router.delete('/:id', authHandler, checkPermission(['repository:delete', 'repository']), repositoryController.deleteDocument);

// Folder routes
router.get('/folders', authHandler, checkPermission(['repository:view', 'repository']), repositoryController.listFolders);
router.post('/folders', authHandler, checkPermission(['repository:upload', 'repository']), repositoryController.createFolder);
router.put('/folders/:id', authHandler, checkPermission(['repository:upload', 'repository']), repositoryController.renameFolder);
router.delete('/folders/:id', authHandler, checkPermission(['repository:delete', 'repository']), repositoryController.deleteFolder);

// Document View Log routes
router.post('/:id/view', authHandler, checkPermission(['repository:view', 'repository']), repositoryController.recordView);
router.get('/:id/views', authHandler, checkPermission(['repository:view', 'repository']), repositoryController.getViewLogs);

module.exports = router;
