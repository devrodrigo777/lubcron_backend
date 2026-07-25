const express = require('express');
const router = express.Router();
const setupController = require('../controllers/setupController');

// 1. Health Status check-points
router.get('/health', setupController.getHealth);

// 2. Seeding utility
router.post('/', setupController.runDatabaseSeed);
router.post('/seed', setupController.runDatabaseSeed);

// 3. Destructive DB Reset (use only in development/sandbox)
router.post('/clean', setupController.resetDatabase);

module.exports = router;
