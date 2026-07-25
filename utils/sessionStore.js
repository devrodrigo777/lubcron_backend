const { prisma } = require('../config/db');

// Initialize in-memory active sessions map
global.activeSessions = global.activeSessions || new Map();

/**
 * Reads a user's session timeout setting from the PostgreSQL database using Prisma.
 * Defaults: ADMIN/SUPER -> 15 minutes, TECHNICIAN -> 240 minutes (4 hours).
 */
async function getSessionTimeout(userId, userRole) {
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { sessionTimeoutMinutes: true }
    });
    if (user && user.sessionTimeoutMinutes !== undefined && user.sessionTimeoutMinutes !== null) {
      return user.sessionTimeoutMinutes;
    }
  } catch (e) {
    console.error('[SessionStore] Error reading session timeout from PostgreSQL:', e);
  }
  
  // Default values: Admin/Super is 15 minutes, Tech is 4 hours (240 mins)
  const isAdmin = userRole === 'ADMIN' || userRole === 'SUPER';
  return isAdmin ? 15 : 240;
}

/**
 * Saves a user's session timeout setting to the PostgreSQL database using Prisma.
 */
async function setSessionTimeout(userId, timeoutMinutes) {
  try {
    const minutesVal = parseInt(timeoutMinutes, 10);
    await prisma.user.update({
      where: { id: userId },
      data: { sessionTimeoutMinutes: minutesVal }
    });
    
    // Also update any active session in memory for this user
    for (const [token, session] of global.activeSessions.entries()) {
      if (session.userId === userId) {
        session.sessionTimeoutMinutes = minutesVal;
      }
    }
  } catch (e) {
    console.error('[SessionStore] Error writing session timeout to PostgreSQL:', e);
  }
}

/**
 * Verifies if the session associated with the token is valid, handles sliding expiration.
 * Does not renew the sliding expiration lastActive timestamp if it is an automated heartbeat.
 */
async function verifySession(token, decoded, isHeartbeat = false) {
  const now = Date.now();
  let session = global.activeSessions.get(token);

  if (!session) {
    // If not in memory (e.g. server restart), initialize it from the saved database setting
    const timeout = await getSessionTimeout(decoded.id, decoded.role);
    session = {
      userId: decoded.id,
      role: decoded.role,
      lastActive: now,
      sessionTimeoutMinutes: timeout
    };
    global.activeSessions.set(token, session);
    return { valid: true, session };
  }

  const elapsedMs = now - session.lastActive;
  const timeoutMs = session.sessionTimeoutMinutes * 60 * 1000;

  if (elapsedMs >= timeoutMs) {
    global.activeSessions.delete(token);
    return { valid: false, message: 'Sua sessão expirou por inatividade. Por favor, faça login novamente.' };
  }

  // Sliding expiration: Update last active timestamp only if it's not a background heartbeat
  if (!isHeartbeat) {
    session.lastActive = now;
  }
  return { valid: true, session };
}

/**
 * Manually renews a session (e.g., in response to a user confirming they want to stay connected).
 */
function renewSession(token) {
  const session = global.activeSessions.get(token);
  if (session) {
    session.lastActive = Date.now();
    return true;
  }
  return false;
}

/**
 * Removes a session upon logout.
 */
function removeSession(token) {
  return global.activeSessions.delete(token);
}

module.exports = {
  getSessionTimeout,
  setSessionTimeout,
  verifySession,
  renewSession,
  removeSession
};
