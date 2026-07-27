const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const authController = require('../controllers/authController');
const authHandler = require('../middlewares/authHandler');

// Rate limiting on login route: max 5 requests per minute per IP
const loginLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Muitas tentativas de login a partir deste IP. Por favor, aguarde 1 minuto e tente novamente.'
  }
});

// 1. Logs in or auto registers technicians with Rate Limiting
router.post('/login', loginLimiter, authController.login);

// 2. Logs out technician and clears httpOnly cookie
router.post('/logout', authHandler, authController.logout);

// 3. Fetch active session details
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
