const express = require('express');
const router = express.Router();
const { rawPool } = require('../config/db');

// Keep track of connected clients
global.activeSseClients = global.activeSseClients || [];

// Create a single database connection to LISTEN to PostgreSQL notifications
let pgListenerClient = null;

async function setupDatabaseTriggers() {
  try {
    const sql = `
      -- Remove funções antigas
      DROP FUNCTION IF EXISTS notify_lubcron_changes_upsert() CASCADE;
      DROP FUNCTION IF EXISTS notify_lubcron_changes_delete() CASCADE;
      DROP FUNCTION IF EXISTS notify_lubcron_changes() CASCADE;

      CREATE OR REPLACE FUNCTION notify_lubcron_changes()
      RETURNS TRIGGER AS $$
      DECLARE
          payload JSON;
          t_id TEXT := '';
      BEGIN
          -- Tabela tenants utiliza o próprio id como tenantId
          IF TG_TABLE_NAME = 'tenants' THEN

              IF TG_OP = 'DELETE' THEN
                  t_id := COALESCE(OLD.id::TEXT, '');
              ELSE
                  t_id := COALESCE(NEW.id::TEXT, '');
              END IF;

          ELSE

              IF TG_OP = 'DELETE' THEN
                  t_id := COALESCE(OLD."tenantId", '');
              ELSE
                  t_id := COALESCE(NEW."tenantId", '');
              END IF;

          END IF;

          payload := json_build_object(
              'table', TG_TABLE_NAME,
              'action', TG_OP,
              'tenantId', t_id
          );

          PERFORM pg_notify('lubcron_updates', payload::TEXT);

          IF TG_OP = 'DELETE' THEN
              RETURN OLD;
          ELSE
              RETURN NEW;
          END IF;
      END;
      $$ LANGUAGE plpgsql;

      -- lubrication_points
      DROP TRIGGER IF EXISTS trg_notify_lubrication_points ON lubrication_points;
      DROP TRIGGER IF EXISTS trg_notify_lubrication_points_upsert ON lubrication_points;
      DROP TRIGGER IF EXISTS trg_notify_lubrication_points_delete ON lubrication_points;

      CREATE TRIGGER trg_notify_lubrication_points
      AFTER INSERT OR UPDATE OR DELETE ON lubrication_points
      FOR EACH ROW EXECUTE PROCEDURE notify_lubcron_changes();

      -- scheduled_tasks
      DROP TRIGGER IF EXISTS trg_notify_scheduled_tasks ON scheduled_tasks;
      DROP TRIGGER IF EXISTS trg_notify_scheduled_tasks_upsert ON scheduled_tasks;
      DROP TRIGGER IF EXISTS trg_notify_scheduled_tasks_delete ON scheduled_tasks;

      CREATE TRIGGER trg_notify_scheduled_tasks
      AFTER INSERT OR UPDATE OR DELETE ON scheduled_tasks
      FOR EACH ROW EXECUTE PROCEDURE notify_lubcron_changes();

      -- task_actions
      DROP TRIGGER IF EXISTS trg_notify_task_actions ON task_actions;
      DROP TRIGGER IF EXISTS trg_notify_task_actions_upsert ON task_actions;
      DROP TRIGGER IF EXISTS trg_notify_task_actions_delete ON task_actions;

      CREATE TRIGGER trg_notify_task_actions
      AFTER INSERT OR UPDATE OR DELETE ON task_actions
      FOR EACH ROW EXECUTE PROCEDURE notify_lubcron_changes();

      -- executions
      DROP TRIGGER IF EXISTS trg_notify_executions ON executions;
      DROP TRIGGER IF EXISTS trg_notify_executions_upsert ON executions;
      DROP TRIGGER IF EXISTS trg_notify_executions_delete ON executions;

      CREATE TRIGGER trg_notify_executions
      AFTER INSERT OR UPDATE OR DELETE ON executions
      FOR EACH ROW EXECUTE PROCEDURE notify_lubcron_changes();

      -- equipments
      DROP TRIGGER IF EXISTS trg_notify_equipments ON equipments;
      DROP TRIGGER IF EXISTS trg_notify_equipments_upsert ON equipments;
      DROP TRIGGER IF EXISTS trg_notify_equipments_delete ON equipments;

      CREATE TRIGGER trg_notify_equipments
      AFTER INSERT OR UPDATE OR DELETE ON equipments
      FOR EACH ROW EXECUTE PROCEDURE notify_lubcron_changes();

      -- areas
      DROP TRIGGER IF EXISTS trg_notify_areas ON areas;
      DROP TRIGGER IF EXISTS trg_notify_areas_upsert ON areas;
      DROP TRIGGER IF EXISTS trg_notify_areas_delete ON areas;

      CREATE TRIGGER trg_notify_areas
      AFTER INSERT OR UPDATE OR DELETE ON areas
      FOR EACH ROW EXECUTE PROCEDURE notify_lubcron_changes();

      -- lubricants
      DROP TRIGGER IF EXISTS trg_notify_lubricants ON lubricants;
      CREATE TRIGGER trg_notify_lubricants
      AFTER INSERT OR UPDATE OR DELETE ON lubricants
      FOR EACH ROW EXECUTE PROCEDURE notify_lubcron_changes();

      -- users
      DROP TRIGGER IF EXISTS trg_notify_users ON users;
      CREATE TRIGGER trg_notify_users
      AFTER INSERT OR UPDATE OR DELETE ON users
      FOR EACH ROW EXECUTE PROCEDURE notify_lubcron_changes();

      -- work_orders
      DROP TRIGGER IF EXISTS trg_notify_work_orders ON work_orders;
      CREATE TRIGGER trg_notify_work_orders
      AFTER INSERT OR UPDATE OR DELETE ON work_orders
      FOR EACH ROW EXECUTE PROCEDURE notify_lubcron_changes();
    `;
    await rawPool.query(sql);
    console.error('[PG Triggers] Triggers de notificação real-time configurados com sucesso.');
  } catch (err) {
    console.error('[PG Triggers Error] Falha ao configurar triggers de notificação:', err);
  }
}

async function startPgListener() {
  if (pgListenerClient) return;
  try {
    // Configure triggers first
    await setupDatabaseTriggers();

    pgListenerClient = await rawPool.connect();
    await pgListenerClient.query('LISTEN lubcron_updates');
    console.log('[PG Listen] Escutando canal "lubcron_updates" com sucesso.');
    
    pgListenerClient.on('notification', (msg) => {
      console.log('[PG Notification] Recebido:', msg.payload);
      
      // Send the event to all active SSE clients
      const activeClients = global.activeSseClients || [];
      activeClients.forEach(client => {
        try {
          client.res.write(`data: ${msg.payload}\n\n`);
        } catch (e) {
          console.error('[SSE Send Error] Falha ao enviar para o cliente:', e);
        }
      });
    });

    pgListenerClient.on('error', (err) => {
      console.error('[PG Listen Error] Erro na conexão do listener:', err);
      pgListenerClient = null;
      setTimeout(startPgListener, 5000);
    });
  } catch (err) {
    console.error('[PG Listen Error] Erro ao iniciar listener:', err);
    pgListenerClient = null;
    setTimeout(startPgListener, 5000);
  }
}

// Start PostgreSQL listening loop
startPgListener();

// SSE Route
router.get('/stream', async (req, res) => {
  const { userId, deviceId, userAgent } = req.query;

  // Setup SSE headers
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': '*'
  });

  // Send an initial handshake keep-alive comment
  res.write(': handshake ok\n\n');

  // Add the client to list
  const clientId = Date.now();
  const clientObj = {
    id: clientId,
    userId: userId || null,
    deviceId: deviceId || null,
    userAgent: userAgent || req.headers['user-agent'] || 'Browser',
    res
  };

  global.activeSseClients.push(clientObj);

  console.log(`[SSE Client Connect] Novo cliente conectado (ID: ${clientId}, User: ${userId}, Device: ${deviceId}). Total: ${global.activeSseClients.length}`);

  // Enforce Single-Device Session Constraint
  if (userId && deviceId) {
    const otherClients = global.activeSseClients.filter(c => c.userId === userId && c.deviceId !== deviceId);
    
    if (otherClients.length > 0) {
      console.log(`[Single Device Constraint] Forçando logout de ${otherClients.length} outros dispositivos para o usuário ${userId}`);
      otherClients.forEach(c => {
        try {
          c.res.write(`data: ${JSON.stringify({ type: 'FORCE_LOGOUT', userId, reason: 'logged_in_elsewhere' })}\n\n`);
        } catch (err) {
          console.error('[SSE Send Error] Falha ao enviar FORCE_LOGOUT:', err);
        }
      });
    }

    // Sync database PushSubscription record for this device
    try {
      const { prisma } = require('../config/db');
      
      const userRecord = await prisma.user.findUnique({
        where: { id: userId },
        select: { tenantId: true }
      });
      const tenantId = userRecord ? userRecord.tenantId : null;
      const endpoint = `sse-only-${deviceId}`;

      const existingSub = await prisma.pushSubscription.findFirst({
        where: { deviceId }
      });

      const forwarded = req.headers['x-forwarded-for'];
      const clientIp = forwarded ? forwarded.split(',')[0].trim() : (req.socket.remoteAddress || '127.0.0.1');

      if (existingSub) {
        await prisma.pushSubscription.update({
          where: { id: existingSub.id },
          data: {
            userId,
            tenantId,
            userAgent: userAgent || req.headers['user-agent'] || 'Browser',
            ipAddress: clientIp,
            lastActive: new Date()
          }
        });
      } else {
        await prisma.pushSubscription.create({
          data: {
            endpoint,
            keys: '{}',
            userId,
            tenantId,
            userAgent: userAgent || req.headers['user-agent'] || 'Browser',
            deviceId,
            ipAddress: clientIp,
            lastActive: new Date()
          }
        });
      }
    } catch (dbErr) {
      console.error('[SSE DB Sync Error] Erro ao sincronizar dispositivo:', dbErr);
    }
  }

  // Handle client disconnection
  req.on('close', () => {
    global.activeSseClients = global.activeSseClients.filter(c => c.id !== clientId);
    console.log(`[SSE Client Disconnect] Cliente desconectado (ID: ${clientId}). Total: ${global.activeSseClients.length}`);
  });
});

module.exports = router;
