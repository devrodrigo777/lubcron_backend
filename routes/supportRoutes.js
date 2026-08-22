const express = require('express');
const router = express.Router();
const supportController = require('../controllers/supportController');
const authHandler = require('../middlewares/authHandler');
const { checkPermission } = require('../middlewares/permissionHandler');

// 1. Logs or registers a support ticket (Support permission)
router.post('/tickets', authHandler, checkPermission(['support:create', 'support']), supportController.createTicket);

// 2. Fetch logged tickets (Support permission)
router.get('/tickets', authHandler, checkPermission(['support:view', 'support']), supportController.listTickets);

module.exports = router;
