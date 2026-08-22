const express = require('express');
const router = express.Router();
const executionController = require('../controllers/executionController');
const authHandler = require('../middlewares/authHandler');
const { checkPermission } = require('../middlewares/permissionHandler');

// 1. Logs task performance executions (Field permission)
router.post('/record', authHandler, checkPermission(['field:execute', 'field']), executionController.record);

// 2. Logs cancellations and task reschedules (Calendar or Field permission)
router.post('/action', authHandler, checkPermission(['calendar:reprogram', 'calendar:cancel', 'calendar', 'field:failure_reasons', 'field:execute', 'field']), executionController.recordAction);
router.get('/actions', authHandler, checkPermission(['calendar:view', 'calendar', 'reports:history', 'reports:view', 'reports', 'field:view', 'field']), executionController.getTaskActions);
router.get('/scheduled-tasks', authHandler, checkPermission(['calendar:view', 'calendar', 'reports:view', 'reports', 'field:view', 'field', 'field:delayed', 'dashboard:view', 'dashboard']), executionController.getScheduledTasks);
router.post('/scheduled-task', authHandler, checkPermission(['calendar:calibrate', 'calendar:reprogram', 'calendar', 'assets:create', 'assets:edit', 'assets']), executionController.createScheduledTask);

// 3. Historical query logs (Calendar, Field, or Reports permission)
router.get('/history', authHandler, checkPermission(['calendar:view', 'calendar', 'field:view', 'field', 'reports:history', 'reports:view', 'reports']), executionController.getHistory);
router.get('/history-light', authHandler, checkPermission(['calendar:view', 'calendar', 'field:view', 'field', 'reports:view', 'reports', 'dashboard:view', 'dashboard']), executionController.getHistoryLight);

// 4. Fast IoT Query with raw pg Pool direct access
router.get('/telemetry/:pointId', authHandler, checkPermission(['calendar:view', 'calendar', 'field:view', 'field', 'reports:temperatures', 'reports:view', 'reports']), executionController.queryTelemetry);

// 5. Dashboard analytics metrics
router.get('/dashboard', authHandler, checkPermission(['dashboard:view', 'dashboard']), executionController.getDashboard);

// 6. Paginated historical logs matching specific filter options (Calendar or Reports permission)
router.get('/history-paginated', authHandler, checkPermission(['calendar:view', 'calendar', 'reports:history', 'reports:view', 'reports', 'field:view', 'field']), executionController.getHistoryPaginated);
router.get('/delayed-paginated', authHandler, checkPermission(['field:delayed', 'field:view', 'field', 'calendar:view', 'calendar']), executionController.getDelayedTasksPaginated);

module.exports = router;
