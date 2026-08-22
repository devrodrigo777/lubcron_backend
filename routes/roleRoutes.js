const express = require('express');
const router = express.Router();
const roleController = require('../controllers/roleController');
const authHandler = require('../middlewares/authHandler');

// 1. List all roles with permissions and user counts
router.get('/', authHandler, roleController.getRoles);

// 2. Create a new custom role
router.post('/', authHandler, roleController.createRole);

// 3. Save / update permissions matrix for all roles in bulk
router.post('/matrix', authHandler, roleController.updateMatrix);

// 4. Reset permissions matrix to factory defaults
router.post('/reset-defaults', authHandler, roleController.resetDefaults);

// 5. Update a specific role
router.put('/:id', authHandler, roleController.updateRole);

// 6. Delete a custom role
router.delete('/:id', authHandler, roleController.deleteRole);

module.exports = router;
