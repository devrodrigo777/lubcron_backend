const express = require('express');
const router = express.Router();
const assetController = require('../controllers/assetController');
const authHandler = require('../middlewares/authHandler');
const { checkPermission } = require('../middlewares/permissionHandler');

// 1. Hierarchical registration (Assets Permission)
router.post('/areas', authHandler, checkPermission(['assets:create', 'assets']), assetController.addArea);
router.post('/equipments', authHandler, checkPermission(['assets:create', 'assets']), assetController.addEquipment);
router.post('/points', authHandler, checkPermission(['assets:create', 'assets']), assetController.addLubricationPoint);
router.post('/import', authHandler, checkPermission(['assets:import', 'assets:create', 'assets']), assetController.importAssets);

// 2. Structuring queries
router.get('/tree', authHandler, checkPermission(['assets:view', 'assets', 'field:view', 'field', 'calendar:view', 'calendar', 'reports:view', 'reports', 'dashboard:view', 'dashboard']), assetController.fetchAssetTree);
router.get('/routing-points', authHandler, checkPermission(['assets:view', 'assets', 'field:view', 'field', 'calendar:view', 'calendar', 'reports:view', 'reports', 'dashboard:view', 'dashboard']), assetController.getRoutingPoints);
router.get('/points/detail/:id', authHandler, checkPermission(['assets:view', 'assets', 'field:view', 'field', 'calendar:view', 'calendar', 'reports:view', 'reports']), assetController.getPointDetail);

// 3. Lubricants CRUD (Lubricants Permission)
router.get('/lubricants', authHandler, checkPermission(['lubricants:view', 'lubricants', 'reports:view', 'reports', 'dashboard:view', 'dashboard', 'field:view', 'field', 'calendar:view', 'calendar', 'assets:view', 'assets']), assetController.fetchLubricants);
router.post('/lubricants', authHandler, checkPermission(['lubricants:create', 'lubricants']), assetController.addLubricant);
router.put('/lubricants/:id', authHandler, checkPermission(['lubricants:edit', 'lubricants']), assetController.updateLubricant);
router.delete('/lubricants/:id', authHandler, checkPermission(['lubricants:delete', 'lubricants']), assetController.deleteLubricant);
router.post('/lubricants/transactions', authHandler, checkPermission(['lubricants:stock', 'lubricants']), assetController.createStockTransaction);
router.get('/lubricants/sustainability-logs', authHandler, checkPermission(['reports:sustainability', 'reports:view', 'reports', 'lubricants:view', 'lubricants', 'lubricants:stock']), assetController.fetchSustainabilityLogs);

// 3.5 Metadata Configuration (Manufacturers, MaterialTypes, LubricationSystems)
router.get('/manufacturers', authHandler, checkPermission(['lubricants:view', 'lubricants', 'assets:view', 'assets', 'admin:view', 'admin']), assetController.fetchManufacturers);
router.post('/manufacturers', authHandler, checkPermission(['lubricants:create', 'lubricants:edit', 'lubricants', 'admin:edit', 'admin']), assetController.addManufacturer);
router.delete('/manufacturers/:id', authHandler, checkPermission(['lubricants:delete', 'lubricants:edit', 'lubricants', 'admin:edit', 'admin']), assetController.deleteManufacturer);

router.get('/material-types', authHandler, checkPermission(['lubricants:view', 'lubricants', 'assets:view', 'assets', 'admin:view', 'admin']), assetController.fetchMaterialTypes);
router.post('/material-types', authHandler, checkPermission(['lubricants:create', 'lubricants:edit', 'lubricants', 'admin:edit', 'admin']), assetController.addMaterialType);
router.delete('/material-types/:id', authHandler, checkPermission(['lubricants:delete', 'lubricants:edit', 'lubricants', 'admin:edit', 'admin']), assetController.deleteMaterialType);

router.get('/lubrication-systems', authHandler, checkPermission(['lubricants:view', 'lubricants', 'assets:view', 'assets', 'admin:view', 'admin']), assetController.fetchLubricationSystems);
router.post('/lubrication-systems', authHandler, checkPermission(['lubricants:create', 'lubricants:edit', 'lubricants', 'admin:edit', 'admin']), assetController.addLubricationSystem);
router.delete('/lubrication-systems/:id', authHandler, checkPermission(['lubricants:delete', 'lubricants:edit', 'lubricants', 'admin:edit', 'admin']), assetController.deleteLubricationSystem);

router.get('/service-types', authHandler, checkPermission(['assets:view', 'assets', 'admin:view', 'admin', 'calendar:view', 'calendar', 'field:view', 'field']), assetController.fetchServiceTypes);
router.post('/service-types', authHandler, checkPermission(['assets:edit', 'assets:create', 'assets', 'admin:edit', 'admin']), assetController.addServiceType);
router.delete('/service-types/:id', authHandler, checkPermission(['assets:edit', 'assets:delete', 'assets', 'admin:edit', 'admin']), assetController.deleteServiceType);

router.get('/operation-states', authHandler, checkPermission(['assets:view', 'assets', 'admin:view', 'admin', 'calendar:view', 'calendar', 'field:view', 'field']), assetController.fetchOperationStates);
router.post('/operation-states', authHandler, checkPermission(['assets:edit', 'assets:create', 'assets', 'admin:edit', 'admin']), assetController.addOperationState);
router.delete('/operation-states/:id', authHandler, checkPermission(['assets:edit', 'assets:delete', 'assets', 'admin:edit', 'admin']), assetController.deleteOperationState);

// 4. Alerts CRUD (Alerts Permission)
router.get('/alerts', authHandler, checkPermission(['alerts:view', 'alerts', 'dashboard:view', 'dashboard', 'reports:deviations', 'reports:view', 'reports', 'field:view', 'field']), assetController.fetchAlerts);
router.post('/alerts', authHandler, checkPermission(['alerts:create', 'alerts', 'field:execute', 'field']), assetController.addAlert);
router.put('/alerts/:id', authHandler, checkPermission(['alerts:resolve', 'alerts']), assetController.updateAlert);
router.delete('/alerts/:id', authHandler, checkPermission(['alerts:resolve', 'alerts']), assetController.deleteAlert);
router.get('/notifications', authHandler, assetController.fetchNotifications);
router.post('/notifications', authHandler, assetController.addNotification);
router.post('/notifications/mark-read', authHandler, assetController.markAllNotificationsRead);
router.post('/notifications/clear', authHandler, assetController.clearNotifications);
router.get('/push/vapid-public-key', authHandler, assetController.getVapidPublicKey);
router.post('/push/subscribe', authHandler, assetController.subscribePush);
router.get('/push/status', authHandler, assetController.getPushStatus);
router.post('/push/test-current', authHandler, assetController.testCurrentPush);

// 5. Hierarchy Update & Delete (Assets Permission)
router.put('/areas/:id', authHandler, checkPermission(['assets:edit', 'assets']), assetController.changeArea);
router.delete('/areas/:id', authHandler, checkPermission(['assets:delete', 'assets']), assetController.removeArea);

router.put('/equipments/:id', authHandler, checkPermission(['assets:edit', 'assets']), assetController.changeEquipment);
router.delete('/equipments/:id', authHandler, checkPermission(['assets:delete', 'assets']), assetController.removeEquipment);

router.put('/points/:id', authHandler, checkPermission(['assets:edit', 'assets']), assetController.changePoint);
router.delete('/points/:id', authHandler, checkPermission(['assets:delete', 'assets']), assetController.removePoint);

router.post('/reorder', authHandler, checkPermission(['assets:edit', 'assets']), assetController.reorderAssets);

// 6. Checklist endpoints
router.get('/checks', authHandler, checkPermission(['assets:view', 'assets', 'field:view', 'field', 'calendar:view', 'calendar']), assetController.fetchCheckLogs);
router.post('/checks', authHandler, checkPermission(['assets:edit', 'assets:create', 'assets', 'field:execute', 'field']), assetController.addCheckLog);

module.exports = router;
