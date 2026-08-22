const express = require('express');
const cors = require('cors');
const path = require('path');
require('dotenv').config();

const { dbConfig } = require('./config/db');
const exampleHandler = require('./middlewares/exampleHandler');
const errorHandler = require('./middlewares/errorHandler');

// Importing modular route files
const setupRoutes = require('./routes/setupRoutes');
const authRoutes = require('./routes/authRoutes');
const assetRoutes = require('./routes/assetRoutes');
const executionRoutes = require('./routes/executionRoutes');
const supportRoutes = require('./routes/supportRoutes');
const companyRoutes = require('./routes/companyRoutes');
const realtimeRoutes = require('./routes/realtimeRoutes');
const repositoryRoutes = require('./routes/repositoryRoutes');
const roleRoutes = require('./routes/roleRoutes');

const cookieParser = require('cookie-parser');

const app = express();
app.set('trust proxy', 1);
const PORT = process.env.BACKEND_PORT || 3001;

// 1. Core Global Middlewares
app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    if (!process.env.ALLOWED_ORIGINS) return callback(null, origin);
    const origins = process.env.ALLOWED_ORIGINS.split(',').map(o => o.trim());
    if (origins.includes(origin) || origins.includes('*')) {
      return callback(null, origin);
    }
    return callback(null, origin);
  },
  credentials: true
}));
app.use(cookieParser());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// 1.2 Maintenance Mode Enforcement Middleware
const maintenanceMiddleware = async (req, res, next) => {
  // Always skip public status checking and server time check
  if (req.originalUrl.includes('/companies/public-status') || req.originalUrl.includes('/time')) {
    return next();
  }

  try {
    const { prisma } = require('./config/db');
    const settings = await prisma.systemSettings.findUnique({
      where: { id: 'singleton' }
    });

    if (settings && settings.appMode === 'MANUTENCAO') {
      const forwarded = req.headers['x-forwarded-for'];
      const clientIp = forwarded ? forwarded.split(',')[0].trim() : (req.socket.remoteAddress || '127.0.0.1');

      let ip = clientIp;
      if (ip.startsWith('::ffff:')) {
        ip = ip.substring(7);
      }

      const allowedIps = (settings.allowlist || '').split(',').map(item => item.trim());
      const isAllowed = allowedIps.includes(ip) || allowedIps.includes(clientIp);

      if (!isAllowed) {
        return res.status(503).json({
          success: false,
          maintenance: true,
          maintenanceStart: settings.maintenanceStart,
          maintenanceEnd: settings.maintenanceEnd,
          message: 'Manutenção técnica no software em andamento. Tente acessar mais tarde.'
        });
      }
    }
  } catch (err) {
    console.error('[MaintenanceMiddleware] Error checking status, skipping block:', err.message);
  }

  next();
};
app.use(maintenanceMiddleware);

// Protected physical uploaded files route with JWT Authentication & Tenant Isolation
const fs = require('fs');
const authHandler = require('./middlewares/authHandler');
const { prisma } = require('./config/db');

const uploadDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

app.get('/uploads/:param1/:param2?', authHandler, async (req, res) => {
  try {
    let companyFolder = '';
    let rawFilename = '';

    if (req.params.param2) {
      companyFolder = req.params.param1;
      rawFilename = req.params.param2;
    } else {
      rawFilename = req.params.param1;
    }

    const filename = path.basename(rawFilename);
    const filepath = companyFolder
      ? path.join(uploadDir, companyFolder, filename)
      : path.join(uploadDir, filename);

    // Prevent directory path traversal attacks
    const resolvedPath = path.resolve(filepath);
    if (!resolvedPath.startsWith(path.resolve(uploadDir))) {
      return res.status(403).json({ success: false, message: 'Acesso negado.' });
    }

    if (!fs.existsSync(resolvedPath)) {
      // Fallback: if requested /uploads/:companyId/:filename but file is in root /uploads/:filename
      if (companyFolder) {
        const rootPath = path.resolve(path.join(uploadDir, filename));
        if (fs.existsSync(rootPath) && rootPath.startsWith(path.resolve(uploadDir))) {
          return res.sendFile(rootPath);
        }
      }
      return res.status(404).json({ success: false, message: 'Arquivo não encontrado.' });
    }

    const userTenantId = req.user ? req.user.tenantId : null;
    const userCompanyId = req.user ? req.user.companyId : null;
    const isSuper = req.user ? req.user.role === 'SUPER' : false;

    // Tenant isolation validation: enforce non-cross-tenant access
    if (!isSuper && userTenantId) {
      if (companyFolder && userCompanyId && companyFolder.toLowerCase() === userCompanyId.toLowerCase()) {
        return res.sendFile(resolvedPath);
      }

      const [executionRecord, checkRecord, alertRecord, repoRecord] = await Promise.all([
        prisma.execution.findFirst({
          where: {
            tenantId: userTenantId,
            photoUrl: { contains: filename }
          },
          select: { id: true }
        }),
        prisma.assetCheckLog.findFirst({
          where: {
            tenantId: userTenantId,
            evidencePhoto: { contains: filename }
          },
          select: { id: true }
        }),
        prisma.equipmentAlert.findFirst({
          where: {
            tenantId: userTenantId,
            evidencePhoto: { contains: filename }
          },
          select: { id: true }
        }),
        prisma.repositoryDocument.findFirst({
          where: {
            tenantId: userTenantId,
            fileUrl: { contains: filename }
          },
          select: { id: true }
        })
      ]);

      const belongsToUserTenant = Boolean(executionRecord || checkRecord || alertRecord || repoRecord);

      const [otherExecution, otherCheck, otherAlert, otherRepo] = await Promise.all([
        prisma.execution.findFirst({
          where: {
            tenantId: { not: userTenantId },
            photoUrl: { contains: filename }
          },
          select: { id: true }
        }),
        prisma.assetCheckLog.findFirst({
          where: {
            tenantId: { not: userTenantId },
            evidencePhoto: { contains: filename }
          },
          select: { id: true }
        }),
        prisma.equipmentAlert.findFirst({
          where: {
            tenantId: { not: userTenantId },
            evidencePhoto: { contains: filename }
          },
          select: { id: true }
        }),
        prisma.repositoryDocument.findFirst({
          where: {
            tenantId: { not: userTenantId },
            fileUrl: { contains: filename }
          },
          select: { id: true }
        })
      ]);

      const belongsToOtherTenant = Boolean(otherExecution || otherCheck || otherAlert || otherRepo);

      if (belongsToOtherTenant && !belongsToUserTenant) {
        console.warn(`[Upload Isolation Block] User ${req.user.id} (Tenant: ${userTenantId}) blocked from viewing file ${filename} owned by another tenant.`);
        return res.status(403).json({ success: false, message: 'Acesso negado. Arquivo pertence a outra empresa.' });
      }
    }

    return res.sendFile(resolvedPath);
  } catch (err) {
    console.error('[Upload Route Error]', err);
    return res.status(500).json({ success: false, message: 'Erro ao carregar arquivo.' });
  }
});

// Network aligned time endpoint
app.get('/time', (req, res) => {
  res.status(200).json({
    success: true,
    serverTime: Date.now()
  });
});

// 2. Custom Auditing Log Middleware
app.use(exampleHandler);

// 3. Mount routes under distinct, intuitive prefixes
app.use('/setup', setupRoutes);
app.use('/auth', authRoutes);
app.use('/assets', assetRoutes);
app.use('/executions', executionRoutes);
app.use('/support', supportRoutes);
app.use('/companies', companyRoutes);
app.use('/realtime', realtimeRoutes);
app.use('/repository', repositoryRoutes);
app.use('/roles', roleRoutes);

// Fallback Route for non-existing endpoints
app.use('*', (req, res) => {
  res.status(404).json({
    success: false,
    message: 'A rota solicitada não existe no servidor do Lubcron.'
  });
});

// 4. Centralized exception handling formatting
app.use(errorHandler);

// 5. Bootstrap Server listener
app.listen(PORT, '0.0.0.0', () => {
  console.log('====================================================');
  console.log(`[Lubcron Server] Rodando no endereço: http://0.0.0.0:${PORT}`);
  console.log(`[Config Postgres] Host: ${dbConfig.host} | Port: ${dbConfig.port}`);
  console.log(`[Config Postgres] Timezone: America/Sao_Paulo (Cron: America/Bahia)`);
  console.log('====================================================');

  // NOTA: Em hospedagem compartilhada (cPanel/Plesk/VPS), as rotinas de cron são executadas
  // externamente pelo Crontab do sistema operacional a cada 1 hora.
  // Descomente o bloco abaixo apenas se preferir execução em memória pelo próprio processo Node.js:
  /*
  try {
    const { runDailySummaryCron } = require('./scripts/dailySummaryCron');
    
    // Verificação inicial 30 segundos após startup
    setTimeout(() => {
      runDailySummaryCron(null, { mode: 'auto' }).catch(err => {
        console.error('[Startup Scheduler] Erro ao checar dailySummaryCron no boot:', err);
      });
    }, 30000);

    // Executa a cada 1 hora (3600000 ms)
    setInterval(() => {
      runDailySummaryCron(null, { mode: 'auto' }).catch(err => {
        console.error('[Hourly Scheduler] Erro ao executar dailySummaryCron:', err);
      });
    }, 60 * 60 * 1000);

    console.log('[Lubcron Scheduler] Agendador horário (1h) do dailySummaryCron iniciado com sucesso.');
  } catch (schedErr) {
    console.error('[Lubcron Scheduler] Erro ao inicializar agendador horário:', schedErr);
  }
  */
});

