const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const authHandler = require('../middlewares/authHandler');

// 1. Logs in or auto registers technicians
router.post('/login', authController.login);

// 2. Fetch active session details
router.get('/profile', authHandler, authController.profile);

// 3. List company users
router.get('/company-users', authHandler, authController.getCompanyUsers);

// 4. Get specific technical metrics and history
router.get('/company-users/:userId/metrics', authHandler, authController.getTechnicianMetrics);

// 5. Update specific technical allowed assets for routing
router.put('/company-users/:userId/allowed-assets', authHandler, authController.updateAllowedAssets);

// 6. Session Management Heartbeat, Extension and Settings Saving
router.post('/heartbeat', authHandler, authController.heartbeat);
router.post('/refresh-session', authHandler, authController.refreshSession);
router.post('/session-timeout', authHandler, authController.saveSessionTimeout);

module.exports = router;
