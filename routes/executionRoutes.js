const express = require('express');
const router = express.Router();
const executionController = require('../controllers/executionController');
const authHandler = require('../middlewares/authHandler');
const { checkPermission } = require('../middlewares/permissionHandler');

// 1. Logs task performance executions (Field permission)
router.post('/record', authHandler, checkPermission('field'), executionController.record);

// 2. Logs cancellations and task reschedules (Calendar or Field permission)
router.post('/action', authHandler, checkPermission(['calendar', 'field']), executionController.recordAction);
router.get('/actions', authHandler, checkPermission(['calendar', 'reports', 'field']), executionController.getTaskActions);
router.get('/scheduled-tasks', authHandler, checkPermission(['calendar', 'reports', 'field']), executionController.getScheduledTasks);
// router.post('/scheduled-task', authHandler, checkPermission(['calendar', 'field', 'assets']), executionController.createScheduledTask);

// 3. Historical query logs (Calendar, Field, or Reports permission)
router.get('/history', authHandler, checkPermission(['calendar', 'field', 'reports']), executionController.getHistory);
router.get('/history-light', authHandler, checkPermission(['calendar', 'field', 'reports', 'dashboard']), executionController.getHistoryLight);

// 4. Fast IoT Query with raw pg Pool direct access
router.get('/telemetry/:pointId', authHandler, checkPermission(['calendar', 'field']), executionController.queryTelemetry);

// 5. Dashboard analytics metrics
router.get('/dashboard', authHandler, checkPermission('dashboard'), executionController.getDashboard);

// 6. Paginated historical logs matching specific filter options (Calendar or Reports permission)
router.get('/history-paginated', authHandler, checkPermission(['calendar', 'reports']), executionController.getHistoryPaginated);
router.get('/delayed-paginated', authHandler, checkPermission(['field']), executionController.getDelayedTasksPaginated);

module.exports = router;
