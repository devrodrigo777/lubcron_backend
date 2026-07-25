const { prisma } = require('../config/db');

class AccessLogService {
  constructor() {
    this.initTable();
  }

  /**
   * Verifies access to the AccessLog model.
   */
  async initTable() {
    try {
      await prisma.accessLog.count();
      console.log('Modelo de logs de acesso [access_logs] verificado com sucesso via Prisma ORM.');
    } catch (err) {
      console.warn('Alerta: Não foi possível acessar a tabela access_logs via Prisma ORM:', err.message);
    }
  }

  /**
   * Records a user access log entry using standard Prisma ORM methods
   */
  async recordAccess(ip, username, name, companyName) {
    try {
      const cleanIp = ip || 'IP desconhecido';
      const cleanUser = username ? username.toLowerCase().trim() : 'Anônimo';
      const cleanName = name || 'Nome desconhecido';
      const cleanCompany = companyName || 'Sem conta';

      // ABSOLUTE CEILING / EXCLUSION OF GLOBAL ADMINISTRATOR
      if (cleanUser === 'admin@lubcron.com' || cleanName.toUpperCase() === 'ADMINISTRADOR GLOBAL' || cleanCompany.includes('Sistema Admin') || cleanCompany.includes('Painel Global')) {
        return; // Exclude global administrator logins and actions from being logged
      }

      // PREVENT DUPLICATES (Registro único por login, e não duplicado)
      // Check if there is an existing log for the same username within the last 5 minutes
      const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
      const recentLog = await prisma.accessLog.findFirst({
        where: {
          username: cleanUser,
          accessedAt: {
            gte: fiveMinutesAgo
          }
        }
      });

      if (recentLog) {
        return; // Prevent duplicate log entries
      }

      await prisma.accessLog.create({
        data: {
          ip: cleanIp,
          username: cleanUser,
          name: cleanName,
          companyName: cleanCompany
        }
      });
    } catch (err) {
      console.error('Erro ao registrar log de acesso via Prisma/ORM:', err);
    }
  }

  /**
   * Fetches latest access logs (limit 150) using standard Prisma ORM methods
   */
  async getAccessLogs() {
    try {
      const res = await prisma.accessLog.findMany({
        orderBy: {
          accessedAt: 'desc'
        },
        take: 150
      });
      return res || [];
    } catch (err) {
      console.error('Erro ao ler logs de acesso via Prisma/ORM:', err);
      return [];
    }
  }

  /**
   * Fetches paginated access logs with filter capacity
   */
  async getAccessLogsPaginated({ page = 1, limit = 10, search = '' }) {
    try {
      const skip = (page - 1) * limit;
      const take = limit;

      const where = {};
      if (search && search.trim() !== '') {
        const cleanSearch = search.trim();
        where.OR = [
          { ip: { contains: cleanSearch, mode: 'insensitive' } },
          { username: { contains: cleanSearch, mode: 'insensitive' } },
          { name: { contains: cleanSearch, mode: 'insensitive' } },
          { companyName: { contains: cleanSearch, mode: 'insensitive' } }
        ];
      }

      const [total, logs] = await prisma.$transaction([
        prisma.accessLog.count({ where }),
        prisma.accessLog.findMany({
          where,
          orderBy: {
            accessedAt: 'desc'
          },
          skip,
          take
        })
      ]);

      return {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        logs: logs || []
      };
    } catch (err) {
      console.error('Erro ao ler logs de acesso paginados:', err);
      return {
        total: 0,
        page,
        limit,
        totalPages: 0,
        logs: []
      };
    }
  }
}

module.exports = new AccessLogService();

