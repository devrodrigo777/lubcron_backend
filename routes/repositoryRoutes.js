const express = require('express');
const router = express.Router();
const authHandler = require('../middlewares/authHandler');
const repositoryController = require('../controllers/repositoryController');

router.get('/', authHandler, repositoryController.listDocuments);
router.post('/', authHandler, repositoryController.createDocument);
router.delete('/:id', authHandler, repositoryController.deleteDocument);

module.exports = router;
