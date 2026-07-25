const { prisma } = require('../config/db');
const webpush = require('web-push');

let publicVapidKey = process.env.VAPID_PUBLIC_KEY;
let privateVapidKey = process.env.VAPID_PRIVATE_KEY;

if (!publicVapidKey || !privateVapidKey) {
  console.error('[Push] Erro ao obter chaves VAPID. Cadastre as variáveis de ambiente VAPID_PUBLIC_KEY e VAPID_PRIVATE_KEY.');
  // try {
  //   const vapidKeys = webpush.generateVAPIDKeys();
  //   publicVapidKey = vapidKeys.publicKey;
  //   privateVapidKey = vapidKeys.privateKey;
  //   console.error("PUBLIC_VAPID_KEY: ", publicVapidKey);
  //   console.error("PRIVATE_VAPID_KEY: ", privateVapidKey);
  //   console.log('[Push] Chaves VAPID geradas automaticamente.');
  // } catch (err) {
  //   console.error('[Push] Erro ao gerar chaves VAPID:', err);
  // }
}

if (publicVapidKey && privateVapidKey) {
  webpush.setVapidDetails(
    'mailto:rodrigolca@gmail.com',
    publicVapidKey,
    privateVapidKey
  );
}

class NotificationService {
  constructor() {
    this.sentPushesCache = new Map();
  }

  getVapidPublicKey() {
    return publicVapidKey || null;
  }

  /**
   * Safe and isolation-compliant generation of a simpler notification alert block.
   */
  async createNotification({ tenantId, title, message, type = 'INFO', targetAudience = null, userIds = null }) {
    try {
      if (!tenantId) {
        console.warn('Sem tenantId informado. Ignorando criação de notificação.');
        return null;
      }

      // Define os metadados da notificação para o middleware do Prisma enviar o push de forma única
      global.lastNotificationMetadata = {
        targetAudience,
        userIds
      };

      // Create notification record in database (dispara o middleware e envia o push único)
      const notif = await prisma.notification.create({
        data: {
          tenantId,
          title,
          message,
          type
        }
      });

      return notif;
    } catch (err) {
      console.error('[NotificationService] Erro ao registrar notificação:', err);
      return null;
    }
  }

  /**
   * Saves or updates a device push subscription.
   */
  async saveSubscription({ subscription, userId, tenantId, deviceId, userAgent, ipAddress }) {
    try {
      if (deviceId) {
        // Clean up temporary sse-only subscriptions for this device to prevent duplicates
        await prisma.pushSubscription.deleteMany({
          where: { endpoint: `sse-only-${deviceId}` }
        }).catch(() => {});
      }

      return await prisma.pushSubscription.upsert({
        where: { endpoint: subscription.endpoint },
        update: {
          keys: JSON.stringify(subscription.keys),
          userId: userId || null,
          tenantId: tenantId || null,
          deviceId: deviceId || undefined,
          userAgent: userAgent || undefined,
          ipAddress: ipAddress || undefined,
          lastActive: new Date()
        },
        create: {
          endpoint: subscription.endpoint,
          keys: JSON.stringify(subscription.keys),
          userId: userId || null,
          tenantId: tenantId || null,
          deviceId: deviceId || null,
          userAgent: userAgent || null,
          ipAddress: ipAddress || null,
          lastActive: new Date()
        }
      });
    } catch (err) {
      console.error('[NotificationService] Erro ao salvar subscription push:', err);
      return null;
    }
  }

  /**
   * Sends web push notification to subscribed devices in PWA.
   */
  async sendPushNotification(title, message, options = {}) {
    try {
      const cacheKey = `${options.tenantId || 'global'}:${title}:${message}`;
      const now = Date.now();
      if (!this.sentPushesCache) {
        this.sentPushesCache = new Map();
      }
      if (this.sentPushesCache.has(cacheKey)) {
        const lastSent = this.sentPushesCache.get(cacheKey);
        if (now - lastSent < 10000) { // 10 seconds deduplication window
          console.log(`[Push Deduplication] Ignorando envio de push duplicado recente para a chave: ${cacheKey}`);
          return;
        }
      }
      this.sentPushesCache.set(cacheKey, now);

      // Limpeza periódica do cache de deduplicação
      if (this.sentPushesCache.size > 500) {
        for (const [key, val] of this.sentPushesCache.entries()) {
          if (now - val > 60000) {
            this.sentPushesCache.delete(key);
          }
        }
      }

      const { tenantId, targetAudience, userIds } = options;
      
      let whereClause = {};
      if (tenantId) {
        whereClause.tenantId = tenantId;
      }

      // Filter based on selected audience/users
      if (userIds && Array.isArray(userIds) && userIds.length > 0) {
        whereClause.userId = { in: userIds };
      } else if (targetAudience) {
        let roles = [];
        if (targetAudience === 'ADMINS_ONLY') {
          roles = ['ADMIN', 'SUPER'];
        } else if (targetAudience === 'ADMINS_AND_TECHS') {
          roles = ['ADMIN', 'SUPER', 'TECHNICIAN'];
        }

        if (roles.length > 0) {
          const matchingUsers = await prisma.user.findMany({
            where: {
              tenantId: tenantId || undefined,
              role: { in: roles }
            },
            select: { id: true }
          });
          const matchingUserIds = matchingUsers.map(u => u.id);
          whereClause.userId = { in: matchingUserIds };
        }
      }

      const subscriptions = await prisma.pushSubscription.findMany({
        where: whereClause
      });

      if (subscriptions.length === 0) return;

      const payload = JSON.stringify({
        title,
        body: message,
        url: '/'
      });

      const sendPromises = subscriptions.map(async (sub) => {
        try {
          await webpush.sendNotification({
            endpoint: sub.endpoint,
            keys: JSON.parse(sub.keys)
          }, payload);
        } catch (err) {
          if (err.statusCode === 410 || err.statusCode === 404) {
            // Delete expired subscriptions
            await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => {});
          }
        }
      });

      await Promise.all(sendPromises);
    } catch (err) {
      console.error('[NotificationService] Falha ao despachar push notifications:', err);
    }
  }

  /**
   * Lists all notifications sorted by most recent first for a specific user.
   */
  async getNotifications(tenantId, userId) {
    return await prisma.notification.findMany({
      where: { 
        tenantId,
        userId,
        deletedAt: null
      },
      orderBy: { createdAt: 'desc' }
    });
  }

  /**
   * Marks all simpler notifications in active scope as read for a specific user.
   */
  async markAllAsRead(tenantId, userId) {
    return await prisma.notification.updateMany({
      where: { tenantId, userId, deletedAt: null },
      data: { read: true }
    });
  }

  /**
   * Performs a soft delete on a notification for a specific user.
   */
  async deleteNotification(id, tenantId, userId) {
    return await prisma.notification.updateMany({
      where: { id, tenantId, userId },
      data: { deletedAt: new Date() }
    });
  }

  /**
   * Sends a real-time push notification test to a specific subscription.
   */
  async sendTestPush(subId) {
    const sub = await prisma.pushSubscription.findUnique({
      where: { id: subId }
    });
    if (!sub) {
      throw new Error('Dispositivo não encontrado no banco de dados.');
    }
    if (!sub.keys || sub.keys === '{}') {
      throw new Error('Este dispositivo não possui chaves PUSH cadastradas (somente suporte a SSE). Ative o PUSH no navegador do dispositivo para testar.');
    }

    const payload = JSON.stringify({
      title: 'Teste de Notificação PUSH',
      body: 'Seu dispositivo de confiabilidade industrial Lubcron foi verificado e está pronto para receber alertas!',
      url: '/'
    });

    await webpush.sendNotification({
      endpoint: sub.endpoint,
      keys: JSON.parse(sub.keys)
    }, payload);
  }
}

module.exports = new NotificationService();
