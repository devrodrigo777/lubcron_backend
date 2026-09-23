const express = require('express');
const router = express.Router();
const companyController = require('../controllers/companyController');
const roleController = require('../controllers/roleController');
const duplicateController = require('../controllers/duplicateController');
const authHandler = require('../middlewares/authHandler');
const { checkPermission } = require('../middlewares/permissionHandler');

// Roles & RBAC Matrix Endpoints
router.get('/roles', authHandler, roleController.getRoles);
router.post('/roles', authHandler, checkPermission(['admin:edit', 'admin']), roleController.createRole);
router.post('/roles/matrix', authHandler, checkPermission(['admin:edit', 'admin']), roleController.updateMatrix);
router.post('/roles/reset-defaults', authHandler, checkPermission(['admin:edit', 'admin']), roleController.resetDefaults);
router.put('/roles/:id', authHandler, checkPermission(['admin:edit', 'admin']), roleController.updateRole);
router.delete('/roles/:id', authHandler, checkPermission(['admin:edit', 'admin']), roleController.deleteRole);

// Global Updates & Improvements
router.get('/global-updates', authHandler, companyController.getGlobalUpdates);
router.post('/global-updates', authHandler, checkPermission(['admin:edit', 'admin']), companyController.addGlobalUpdate);
router.delete('/global-updates/:id', authHandler, checkPermission(['admin:edit', 'admin']), companyController.deleteGlobalUpdate);

// System Settings & Mode Controls (Public Status does not require authentication)

router.get('/public-status', companyController.getPublicSystemStatus);
router.get('/system-settings', authHandler, checkPermission(['admin:view', 'admin']), companyController.getSystemSettings);
router.post('/system-settings', authHandler, checkPermission(['admin:edit', 'admin']), companyController.updateSystemSettings);
router.post('/trigger-software-update', authHandler, checkPermission(['admin:edit', 'admin']), companyController.triggerSoftwareUpdate);

// 1.5. Fetch access logs for monitoring
router.get('/access-logs', authHandler, checkPermission(['admin:view', 'admin']), companyController.getAccessLogs);

// Duplicate Records Audit & Cleanup
router.get('/duplicates', authHandler, checkPermission(['admin:view', 'admin']), duplicateController.getDuplicates);
router.delete('/duplicates/:type/:id', authHandler, checkPermission(['admin:edit', 'admin']), duplicateController.deleteDuplicate);
router.post('/duplicates/clean-batch', authHandler, checkPermission(['admin:edit', 'admin']), duplicateController.cleanBatch);

// Cron Job Timeline Logs & On-demand Execution
router.get('/cron-logs', authHandler, checkPermission(['admin:view', 'admin']), companyController.getCronLogs);
router.post('/cron-run', authHandler, checkPermission(['admin:edit', 'admin']), companyController.runCronOnDemand);

// Device Administration endpoints
router.get('/devices', authHandler, checkPermission(['admin:view', 'admin']), companyController.listDevices);
router.post('/devices/:id/test-push', authHandler, checkPermission(['admin:edit', 'admin']), companyController.testPushDevice);
router.post('/devices/:id/logout', authHandler, checkPermission(['admin:edit', 'admin']), companyController.logoutDevice);

// Company Config & Holiday Management
router.get('/config', authHandler, companyController.getTenantConfig);
router.post('/:id/holidays', authHandler, checkPermission(['admin:edit', 'admin']), companyController.addHoliday);
router.delete('/:id/holidays/:holidayId', authHandler, checkPermission(['admin:edit', 'admin']), companyController.removeHoliday);

// 1. Lists commercial tenants registered on the system
router.get('/', authHandler, checkPermission(['admin:view', 'admin']), companyController.list);

// 2. Provisions a new tenant with a corresponding Admin account user
router.post('/', authHandler, checkPermission(['admin:edit', 'admin']), companyController.create);

// 3. Updates a tenant registered on the system
router.put('/:id', authHandler, checkPermission(['admin:edit', 'admin']), companyController.update);

// 4. Deletes a tenant from the database (restricted cascading)
router.delete('/:id', authHandler, checkPermission(['admin:edit', 'admin']), companyController.remove);

// 4. List users for a company (tenant)
router.get('/:id/users', authHandler, checkPermission(['users:view', 'users', 'admin:view', 'admin']), companyController.listUsers);

// List service types for a company (tenant)
router.get('/:id/service-types', authHandler, companyController.listServiceTypes);

// 5. Create user for a company (tenant)
router.post('/:id/users', authHandler, checkPermission(['users:manage_assets', 'users', 'admin:edit', 'admin']), companyController.createUser);

// 6. Update user (password, role, name, permissions) for a company
router.put('/:id/users/:userId', authHandler, checkPermission(['users:manage_assets', 'users', 'admin:edit', 'admin']), companyController.updateUser);

// 7. Delete user from a company
router.delete('/:id/users/:userId', authHandler, checkPermission(['users:manage_assets', 'users', 'admin:edit', 'admin']), companyController.deleteUser);

module.exports = router;
