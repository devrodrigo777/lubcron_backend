const express = require('express');
const router = express.Router();
const assetController = require('../controllers/assetController');
const authHandler = require('../middlewares/authHandler');
const { checkPermission } = require('../middlewares/permissionHandler');

// 1. Hierarchical registration (Assets Permission)
router.post('/areas', authHandler, checkPermission('assets'), assetController.addArea);
router.post('/equipments', authHandler, checkPermission('assets'), assetController.addEquipment);
router.post('/points', authHandler, checkPermission('assets'), assetController.addLubricationPoint);
router.post('/import', authHandler, checkPermission('assets'), assetController.importAssets);

// 2. Structuring queries
router.get('/tree', authHandler, checkPermission(['assets', 'field', 'calendar', 'reports', 'dashboard']), assetController.fetchAssetTree);
router.get('/routing-points', authHandler, checkPermission(['assets', 'field', 'calendar', 'reports', 'dashboard']), assetController.getRoutingPoints);
router.get('/points/detail/:id', authHandler, assetController.getPointDetail);

// 3. Lubricants CRUD (Lubricants Permission)
router.get('/lubricants', authHandler, checkPermission(['lubricants', 'reports', 'dashboard', 'field', 'calendar']), assetController.fetchLubricants);
router.post('/lubricants', authHandler, checkPermission('lubricants'), assetController.addLubricant);
router.put('/lubricants/:id', authHandler, checkPermission('lubricants'), assetController.updateLubricant);
router.delete('/lubricants/:id', authHandler, checkPermission('lubricants'), assetController.deleteLubricant);
router.post('/lubricants/transactions', authHandler, checkPermission('lubricants'), assetController.createStockTransaction);
router.get('/lubricants/sustainability-logs', authHandler, assetController.fetchSustainabilityLogs);

// 3.5 Metadata Configuration (Manufacturers, MaterialTypes, LubricationSystems)
router.get('/manufacturers', authHandler, checkPermission('lubricants'), assetController.fetchManufacturers);
router.post('/manufacturers', authHandler, checkPermission('lubricants'), assetController.addManufacturer);
router.delete('/manufacturers/:id', authHandler, checkPermission('lubricants'), assetController.deleteManufacturer);

router.get('/material-types', authHandler, checkPermission('lubricants'), assetController.fetchMaterialTypes);
router.post('/material-types', authHandler, checkPermission('lubricants'), assetController.addMaterialType);
router.delete('/material-types/:id', authHandler, checkPermission('lubricants'), assetController.deleteMaterialType);

router.get('/lubrication-systems', authHandler, checkPermission('lubricants'), assetController.fetchLubricationSystems);
router.post('/lubrication-systems', authHandler, checkPermission('lubricants'), assetController.addLubricationSystem);
router.delete('/lubrication-systems/:id', authHandler, checkPermission('lubricants'), assetController.deleteLubricationSystem);

router.get('/service-types', authHandler, assetController.fetchServiceTypes);
router.post('/service-types', authHandler, assetController.addServiceType);
router.delete('/service-types/:id', authHandler, assetController.deleteServiceType);

router.get('/operation-states', authHandler, assetController.fetchOperationStates);
router.post('/operation-states', authHandler, assetController.addOperationState);
router.delete('/operation-states/:id', authHandler, assetController.deleteOperationState);

// 4. Alerts CRUD (Alerts Permission)
router.get('/alerts', authHandler, checkPermission('alerts'), assetController.fetchAlerts);
router.post('/alerts', authHandler, checkPermission('alerts'), assetController.addAlert);
router.put('/alerts/:id', authHandler, checkPermission('alerts'), assetController.updateAlert);
router.delete('/alerts/:id', authHandler, checkPermission('alerts'), assetController.deleteAlert);
router.get('/notifications', authHandler, checkPermission('alerts'), assetController.fetchNotifications);
router.post('/notifications', authHandler, checkPermission('alerts'), assetController.addNotification);
router.post('/notifications/mark-read', authHandler, checkPermission('alerts'), assetController.markAllNotificationsRead);
router.post('/notifications/clear', authHandler, checkPermission('alerts'), assetController.clearNotifications);
router.get('/push/vapid-public-key', authHandler, assetController.getVapidPublicKey);
router.post('/push/subscribe', authHandler, assetController.subscribePush);
router.get('/push/status', authHandler, assetController.getPushStatus);
router.post('/push/test-current', authHandler, assetController.testCurrentPush);

// 5. Hierarchy Update & Delete (Assets Permission)
router.put('/areas/:id', authHandler, checkPermission('assets'), assetController.changeArea);
router.delete('/areas/:id', authHandler, checkPermission('assets'), assetController.removeArea);

router.put('/equipments/:id', authHandler, checkPermission('assets'), assetController.changeEquipment);
router.delete('/equipments/:id', authHandler, checkPermission('assets'), assetController.removeEquipment);

router.put('/points/:id', authHandler, checkPermission('assets'), assetController.changePoint);
router.delete('/points/:id', authHandler, checkPermission('assets'), assetController.removePoint);

router.post('/reorder', authHandler, checkPermission('assets'), assetController.reorderAssets);

// 6. Checklist endpoints
router.get('/checks', authHandler, assetController.fetchCheckLogs);
router.post('/checks', authHandler, assetController.addCheckLog);

module.exports = router;
