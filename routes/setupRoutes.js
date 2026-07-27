const express = require('express');
const router = express.Router();
const setupController = require('../controllers/setupController');
const authHandler = require('../middlewares/authHandler');

// 1. Health Status check-points
router.get('/health', setupController.getHealth);

// 2. Seeding utility
router.post('/', authHandler, setupController.runDatabaseSeed);
router.post('/seed', authHandler, setupController.runDatabaseSeed);

// 3. Destructive DB Reset (use only in development/sandbox)
router.post('/clean', authHandler, setupController.resetDatabase);

module.exports = router;
