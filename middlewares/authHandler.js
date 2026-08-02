const jwt = require('jsonwebtoken');
const sessionStore = require('../utils/sessionStore');
const { prisma } = require('../config/db');

if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET obrigatório');
const JWT_SECRET = process.env.JWT_SECRET; // || 'lubcron_ultra_secure_secret_key_9955';

/**
 * Robust JWT Validation, Real-Time Permission/Role Revalidation and Tenant Isolation middleware.
 * Incorporates backend-managed sliding session expiration and live DB permissions revalidation.
 */
async function authHandler(req, res, next) {
  let token = null;

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.split(' ')[1];
  } else if (req.query && req.query.token) {
    token = req.query.token;
  } else if (req.cookies && req.cookies.token) {
    token = req.cookies.token;
  }

  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Token de autenticação ausente ou não fornecido.'
    });
  }

  try {
    // Cryptographically verify the token structure and secure signature
    const decoded = jwt.verify(token, JWT_SECRET);
    
    // Determine if this is an automated heartbeat request
    const isHeartbeat = req.path === '/heartbeat' || req.originalUrl.endsWith('/heartbeat');
    
    // Verify the session on the backend side (Inactivity timeout + Sliding expiration)
    const sessionCheck = await sessionStore.verifySession(token, decoded, isHeartbeat);
    if (!sessionCheck.valid) {
      return res.status(401).json({
        success: false,
        message: sessionCheck.message || 'Sessão expirada por inatividade. Realize o login novamente.'
      });
    }

    // Live Revalidation: Fetch current user record, role and permissions directly from DB
    const dbUser = await prisma.user.findUnique({
      where: { id: decoded.id },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        permissions: true,
        tenantId: true,
        tenant: {
          select: { name: true, companyId: true }
        }
      }
    });

    if (!dbUser) {
      return res.status(401).json({
        success: false,
        message: 'Usuário não encontrado ou permissões revogadas.'
      });
    }

    // Attach freshly validated user payload to request
    req.user = {
      id: dbUser.id,
      email: dbUser.email || decoded.email,
      name: dbUser.name || decoded.name,
      role: dbUser.role, // Live role from DB
      permissions: dbUser.permissions || '', // Live permissions from DB
      tenantId: dbUser.tenantId,
      companyId: dbUser.tenant ? dbUser.tenant.companyId : (decoded.companyId || dbUser.tenantId),
      tenantName: dbUser.tenant ? dbUser.tenant.name : (decoded.tenantName || dbUser.tenantId),
      token: token // Attach original token for explicit logout or renew calls
    };

    next();
  } catch (error) {
    console.error('[Auth Middleware] JWT decode rejection error:', error.message);
    return res.status(401).json({
      success: false,
      message: 'Sessão expirada ou assinatura de token inválida. Por favor, realize o login novamente.'
    });
  }
}

module.exports = authHandler;
