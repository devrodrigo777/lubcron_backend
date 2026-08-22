const roleService = require('../services/roleService');

/**
 * Resolves all effective permissions for a user (combining role permissions, explicit permissions, and bypasses).
 */
function resolveUserPermissions(user) {
  if (!user) return new Set();

  const userRole = (user.role || '').toUpperCase();

  // SUPER level has global permission bypass
  if (userRole === 'SUPER') {
    return new Set(['*']);
  }

  const perms = new Set();

  // 1. Explicit user permissions string or array
  if (user.permissions && typeof user.permissions === 'string') {
    user.permissions
      .split(',')
      .map(p => p.trim())
      .filter(Boolean)
      .forEach(p => perms.add(p));
  } else if (Array.isArray(user.permissions)) {
    user.permissions.forEach(p => perms.add(p));
  }

  // 2. Fetch role definition permissions from roleService
  try {
    const roles = typeof roleService._readRoles === 'function' ? roleService._readRoles() : [];
    const matchedRole = roles.find(r => 
      (r.code && r.code.toUpperCase() === userRole) || 
      (r.id && r.id.toLowerCase() === (user.role || '').toLowerCase()) ||
      (r.name && r.name.toUpperCase() === userRole)
    );

    if (matchedRole && Array.isArray(matchedRole.permissions)) {
      matchedRole.permissions.forEach(p => perms.add(p));
    } else if (userRole === 'ADMIN') {
      // Default fallback for ADMIN role if not found in custom matrix
      perms.add('*');
    }
  } catch (err) {
    console.error('[permissionHandler] Error resolving role permissions:', err);
    if (userRole === 'ADMIN') {
      perms.add('*');
    }
  }

  return perms;
}

/**
 * Checks whether userPerms has the required single permission, accounting for category broad perms, wildcards, and aliases.
 */
function matchSinglePermission(userPerms, reqPerm) {
  if (!reqPerm) return true;
  if (userPerms.has('*')) return true;
  if (userPerms.has(reqPerm)) return true;

  // Handle aliases
  if (reqPerm === 'reports:roi' && userPerms.has('reports:trends')) return true;
  if (reqPerm === 'reports:trends' && userPerms.has('reports:roi')) return true;

  // If required permission is granular (e.g. "assets:create", "reports:consumption", "lubricants:stock")
  if (reqPerm.includes(':')) {
    const category = reqPerm.split(':')[0];
    // If user has full category access (legacy "assets" or "assets:*")
    if (userPerms.has(category) || userPerms.has(`${category}:*`)) {
      return true;
    }
  } else {
    // If required permission is broad category (e.g. "assets", "reports", "field")
    // If user has any action in this category, allow category-level access
    if (userPerms.has(`${reqPerm}:*`)) return true;
    for (const p of userPerms) {
      if (p.startsWith(`${reqPerm}:`)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Middleware of strict permission validation
 * Can take a single permission string or an array of strings (where user needs at least one).
 */
function checkPermission(permissionId) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Usuário não autenticado.'
      });
    }

    // SUPER level bypass
    if (req.user.role === 'SUPER') {
      return next();
    }

    const userPerms = resolveUserPermissions(req.user);
    const reqPerms = Array.isArray(permissionId) ? permissionId : [permissionId];

    const hasPermission = reqPerms.some(p => matchSinglePermission(userPerms, p));

    if (hasPermission) {
      return next();
    }

    return res.status(403).json({
      success: false,
      message: `Acesso negado. Você não possui nenhuma das permissões [${reqPerms.join(', ')}] necessárias para realizar esta ação.`
    });
  };
}

module.exports = { checkPermission, resolveUserPermissions, matchSinglePermission };

