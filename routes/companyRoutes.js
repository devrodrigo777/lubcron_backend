const express = require('express');
const router = express.Router();
const companyController = require('../controllers/companyController');
const authHandler = require('../middlewares/authHandler');

// Global Updates & Improvements
router.get('/global-updates', authHandler, companyController.getGlobalUpdates);
router.post('/global-updates', authHandler, companyController.addGlobalUpdate);
router.delete('/global-updates/:id', authHandler, companyController.deleteGlobalUpdate);

// System Settings & Mode Controls (Public Status does not require authentication)

router.get('/public-status', companyController.getPublicSystemStatus);
router.get('/system-settings', authHandler, companyController.getSystemSettings);
router.post('/system-settings', authHandler, companyController.updateSystemSettings);
router.post('/trigger-software-update', authHandler, companyController.triggerSoftwareUpdate);

// 1.5. Fetch access logs for monitoring
router.get('/access-logs', authHandler, companyController.getAccessLogs);

// Cron Job Timeline Logs & On-demand Execution
router.get('/cron-logs', authHandler, companyController.getCronLogs);
router.post('/cron-run', authHandler, companyController.runCronOnDemand);

// Device Administration endpoints
router.get('/devices', authHandler, companyController.listDevices);
router.post('/devices/:id/test-push', authHandler, companyController.testPushDevice);
router.post('/devices/:id/logout', authHandler, companyController.logoutDevice);

// Company Config & Holiday Management
router.get('/config', authHandler, companyController.getTenantConfig);
router.post('/:id/holidays', authHandler, companyController.addHoliday);
router.delete('/:id/holidays/:holidayId', authHandler, companyController.removeHoliday);

// 1. Lists commercial tenants registered on the system
router.get('/', authHandler, companyController.list);

// 2. Provisions a new tenant with a corresponding Admin account user
router.post('/', authHandler, companyController.create);

// 3. Updates a tenant registered on the system
router.put('/:id', authHandler, companyController.update);

// 4. Deletes a tenant from the database (restricted cascading)
router.delete('/:id', authHandler, companyController.remove);

// 4. List users for a company (tenant)
router.get('/:id/users', authHandler, companyController.listUsers);

// List service types for a company (tenant)
router.get('/:id/service-types', authHandler, companyController.listServiceTypes);

// 5. Create user for a company (tenant)
router.post('/:id/users', authHandler, companyController.createUser);

// 6. Update user (password, role, name, permissions) for a company
router.put('/:id/users/:userId', authHandler, companyController.updateUser);

// 7. Delete user from a company
router.delete('/:id/users/:userId', authHandler, companyController.deleteUser);

module.exports = router;
