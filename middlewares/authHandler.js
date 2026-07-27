const jwt = require('jsonwebtoken');
const sessionStore = require('../utils/sessionStore');

if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET obrigatório');
const JWT_SECRET = process.env.JWT_SECRET; // || 'lubcron_ultra_secure_secret_key_9955';

/**
 * Robust JWT Validation and Tenant Isolation middleware.
 * Incorporates backend-managed sliding session expiration.
 */
async function authHandler(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader) {
    return res.status(401).json({
      success: false,
      message: 'Token de autenticação ausente ou não fornecido no cabeçalho.'
    });
  }

  const parts = authHeader.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer') {
    return res.status(401).json({
      success: false,
      message: 'Formato do token de autenticação é inválido. Use: Bearer <TOKEN>'
    });
  }

  const token = parts[1];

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

    // Attach user payload to the request for controller consumption
    req.user = {
      id: decoded.id,
      email: decoded.email,
      name: decoded.name,
      role: decoded.role,
      permissions: decoded.permissions || '',
      tenantId: decoded.tenantId,
      tenantName: decoded.tenantName,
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
