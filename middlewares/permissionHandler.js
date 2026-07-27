const { prisma } = require('../config/db');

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

    // 1. SUPER level has global permission bypass
    if (req.user.role === 'SUPER') {
      return next();
    }

    // 2. ADMIN level has default bypass if permissions are completely empty
    // CHANGED: ADMIN no longer has global permission bypass
    // if (req.user.role === 'ADMIN' && (!req.user.permissions || req.user.permissions.trim() === '')) {
    //   return next();
    // }

    // 3. Split and seek permission matches
    const permissions = req.user.permissions 
      ? req.user.permissions.split(',').map(p => p.trim()).filter(Boolean) 
      : [];

    const reqPerms = Array.isArray(permissionId) ? permissionId : [permissionId];
    const hasAny = reqPerms.some(p => permissions.includes(p));

    if (hasAny) {
      return next();
    }

    return res.status(403).json({
      success: false,
      message: `Acesso negado. Você não possui nenhuma das permissões [${reqPerms.join(', ')}] necessárias para realizar esta ação.`
    });
  };
}

module.exports = { checkPermission };
