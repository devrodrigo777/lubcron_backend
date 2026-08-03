const { PrismaClient } = require('@prisma/client');
const { Pool } = require('pg');
require('dotenv').config();

// 1. Configuração baseada estritamente nas variáveis limpas do cPanel
const dbConfig = {
  user: process.env.DB_USER,
  host: process.env.DB_HOST || '127.0.0.200',
  database: process.env.DB_NAME,
  password: process.env.DB_PASSWORD,
  port: parseInt(process.env.DB_PORT || '5432', 10),
};

const useSsl = String(process.env.PG_SSL || '').toLowerCase() === 'true';

// 2. Monta a connection string dinamicamente para o Prisma (evita erro de string vazia no cPanel)
const connectionString = process.env.DATABASE_URL || 
  `postgresql://${dbConfig.user}:${encodeURIComponent(dbConfig.password)}@${dbConfig.host}:${dbConfig.port}/${dbConfig.database}?schema=public`;

// Injeta a string de conexão de volta no processo para o Prisma ler internamente
process.env.DATABASE_URL = connectionString;

// 3. Instância nativa do Pool (Sem conflito de propriedades)
const rawPool = new Pool({
  user: dbConfig.user,
  host: dbConfig.host,
  database: dbConfig.database,
  password: dbConfig.password,
  port: dbConfig.port,
  ssl: useSsl ? { rejectUnauthorized: false } : false,
  // Limita o pool para não estourar a memória compartilhada da hospedagem cPanel
  max: 10, 
  idleTimeoutMillis: 30000,
});

// Garante o timezone correto em cada nova conexão do Pool do IoT
rawPool.on('connect', (client) => {
  client.query(`SET timezone = 'America/Sao_Paulo'`).catch(err => {
    console.error('Erro ao aplicar timezone na conexão nativa:', err.stack);
  });
});

// 4. Inicialização do Prisma Client usando a string montada
const prisma = new PrismaClient({
  log: process.env.NODE_ENV === 'production' ? ['error'] : ['info', 'warn', 'error'],
});

// Middleware para interceptar criação de notificações operacionais e disparar push de forma única
prisma.$use(async (params, next) => {
  // Captura os metadados antes que outra operação concorrente possa sobrescrever
  const meta = global.lastNotificationMetadata;
  global.lastNotificationMetadata = null; // limpa imediatamente

  // Se for criação de notificação sem userId, expande para criar uma notificação para cada usuário correspondente do tenant
  if (params.model === 'Notification' && params.action === 'create' && !params.args?.data?.userId) {
    try {
      const tenantId = params.args.data.tenantId;
      const title = params.args.data.title;
      const message = params.args.data.message;
      const type = params.args.data.type || 'INFO';

      let whereUser = { tenantId };
      if (meta && meta.userIds && Array.isArray(meta.userIds) && meta.userIds.length > 0) {
        whereUser.id = { in: meta.userIds };
      } else if (meta && meta.targetAudience) {
        let roles = [];
        if (meta.targetAudience === 'ADMINS_ONLY') {
          roles = ['ADMIN', 'SUPER'];
        } else if (meta.targetAudience === 'ADMINS_AND_TECHS') {
          roles = ['ADMIN', 'SUPER', 'TECHNICIAN'];
        }
        if (roles.length > 0) {
          whereUser.role = { in: roles };
        }
      } else {
        // Regra inteligente baseada no tipo para inserções diretas
        let roles = ['ADMIN', 'SUPER'];
        if (['ASSETS', 'LUBRICANTS', 'EXECUTION'].includes(type)) {
          roles = ['ADMIN', 'SUPER', 'TECHNICIAN'];
        }
        whereUser.role = { in: roles };
      }

      const users = await prisma.user.findMany({
        where: whereUser,
        select: { id: true }
      });

      if (users.length > 0) {
        let lastNotif = null;
        for (const u of users) {
          lastNotif = await prisma.notification.create({
            data: {
              tenantId,
              userId: u.id,
              title,
              message,
              type
            }
          });
        }
        return lastNotif;
      }
    } catch (err) {
      console.error('[Prisma Middleware] Erro ao expandir notificação por usuário:', err);
    }
  }

  const result = await next(params);
  
  if (params.model === 'Notification' && params.action === 'create') {
    try {
      const notificationService = require('../services/notificationService');
      const notif = result;
      
      // Do not send web push notifications for asset or lubricant changes
      if (notif && ['ASSETS', 'LUBRICANTS'].includes(notif.type)) {
        return result;
      }

      if (notif.userId) {
        notificationService.sendPushNotification(notif.title, notif.message, {
          tenantId: notif.tenantId,
          userIds: [notif.userId]
        }).catch(err => console.error('[PushMiddleware] Erro ao enviar push para usuário:', err));
      } else {
        notificationService.sendPushNotification(notif.title, notif.message, {
          tenantId: notif.tenantId,
          targetAudience: 'ADMINS_ONLY'
        }).catch(err => console.error('[PushMiddleware] Erro ao enviar push global:', err));
      }
    } catch (err) {
      console.error('[PushMiddleware] Erro ao processar push automático:', err);
    }
  }
  
  return result;
});

module.exports = {
  prisma,
  rawPool,
  dbConfig
};