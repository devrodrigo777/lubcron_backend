const { prisma } = require('../config/db');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'lubcron_ultra_secure_secret_key_9955';

class AuthService {
  /**
   * Performs high-security user authentication.
   */
  async loginTechnician(email, password, companyId) {
    if (!email || !password) {
      throw new Error('E-mail e senha são obrigatórios para realizar o login.');
    }

    // 1. Fetch user by email or username based on email format regex
    const cleanInput = email.toLowerCase().trim();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    // 2. Safely fetch user by email or username and by company
    const user = await prisma.user.findFirst({
      where: {
        tenant: {
          is: { companyId }
        },
        OR: [
          {
            email: {
              equals: cleanInput,
              mode: 'insensitive'
            }
          },
          {
            username: {
              equals: cleanInput,
              mode: 'insensitive'
            }
          }
        ]
      },
      include: {
        tenant: true
      }
    });

    if (!user) {
      throw new Error('Empresa, usuário ou senha inválidos.');
    }

    // 2. Safely verify bcrypt password matches
    const isPasswordValid = await bcrypt.compare(password, user.password || '');
    if (!isPasswordValid) {
      throw new Error('Empresa, usuário ou senha inválidos.');
    }

    // 3. Verify company (unless it's the global super admin: admin@lubcron.com)
    if (user.email !== 'admin@lubcron.com') {
      if (!companyId) {
        throw new Error('Identificador da empresa é obrigatório.');
      }
      
      const cleanCompanyId = companyId.trim().toLowerCase();
      const tenantCompanyId = (user.tenant?.companyId || '').trim().toLowerCase();
      const tenantName = (user.tenant?.name || '').trim().toLowerCase();

      // Check if the provided companyId matches the tenant's companyId (slug) OR the tenant's name
      if (tenantCompanyId !== cleanCompanyId) {
        throw new Error('A empresa informada não coincide com as credenciais do usuário.');
      }
    }

    // 3. Set up the secure JWT session structure
    const token = jwt.sign(
      {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        permissions: user.permissions || '',
        tenantId: user.tenantId,
        companyId: user.tenant?.companyId || '',
        tenantName: user.tenant?.name || 'Lubcron Client'
      },
      JWT_SECRET,
      { expiresIn: '1d' } // Active for 1 day for maximum security compliance as requested
    );

    return {
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        permissions: user.permissions || '',
        tenantId: user.tenantId,
        companyId: user.tenant?.companyId || '',
        tenantName: user.tenant?.name || 'Lubcron Client'
      }
    };
  }

  /**
   * Validates active technician sessions out of the token payload.
   */
  async getProfile(userId) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { tenant: true }
    });

    if (!user) {
      throw new Error('Usuário correspondente à sessão não existe mais.');
    }

    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      permissions: user.permissions || '',
      tenantId: user.tenantId,
      tenantName: user.tenant?.name || 'Lubcron Client'
    };
  }

  /**
   * Safe list of users inside a tenant with secure field filtering.
   */
  async getUsersByTenant(tenantId) {
    return await prisma.user.findMany({
      where: { tenantId },
      select: {
        id: true,
        email: true,
        username: true,
        name: true,
        role: true,
        permissions: true,
        allowedAssets: true,
        createdAt: true
      },
      orderBy: { name: 'asc' }
    });
  }

  /**
   * Updates allowedAssets for a specific user to restrict maintenance asset visibility.
   */
  async updateUserAllowedAssets(tenantId, userId, allowedAssets) {
    // 1. Verify user exists and belongs to the same tenant
    const targetUser = await prisma.user.findUnique({
      where: { id: userId }
    });

    if (!targetUser || targetUser.tenantId !== tenantId) {
      throw new Error('Acesso não autorizado ou usuário inexistente para a empresa identificada.');
    }

    // 2. Perform the update
    return await prisma.user.update({
      where: { id: userId },
      data: {
        allowedAssets: allowedAssets || ""
      }
    });
  }

  /**
   * Generates deep metrics and auditable paginated execution logs for a technician.
   */
  async getTechnicianMetricsAndHistory(userId, tenantId, page = 1, limit = 10) {
    const skip = (page - 1) * limit;

    // Verify user exists and belongs to the same tenant first
    const targetUser = await prisma.user.findUnique({
      where: { id: userId }
    });

    if (!targetUser || targetUser.tenantId !== tenantId) {
      throw new Error('Acesso não autorizado ou usuário inexistente para a empresa identificada.');
    }

    // 1. Paginated auditable activities
    const total = await prisma.execution.count({
      where: {
        technicianId: userId,
        tenantId
      }
    });

    const activities = await prisma.execution.findMany({
      where: {
        technicianId: userId,
        tenantId
      },
      include: {
        point: {
          select: {
            id: true,
            name: true,
            equipment: {
              select: {
                id: true,
                name: true,
                tag: true
              }
            },
            lubricant: {
              select: {
                id: true,
                name: true,
                type: true,
                pricePerUnit: true
              }
            }
          }
        }
      },
      orderBy: { performedAt: 'desc' },
      skip,
      take: limit
    });

    // 2. Metrics calculation
    const allExecutions = await prisma.execution.findMany({
      where: {
        technicianId: userId,
        tenantId
      },
      select: {
        status: true,
        performedAt: true,
        quantity: true
      }
    });

    let executedCount = 0;
    let notExecutedCount = 0;
    let totalLubeQuantity = 0;

    // Group executions by date for performance graph metrics
    const performanceByDate = {};

    const formatBahiaDate = (dateObj) => {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Bahia',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(dateObj);
    };

    allExecutions.forEach(e => {
      if (e.status === 'EXECUTED') {
        executedCount++;
        // Keep parse safe in case quantity is string
        const qtyVal = typeof e.quantity === 'string' ? parseFloat(e.quantity) : (e.quantity || 0);
        totalLubeQuantity += isNaN(qtyVal) ? 0 : qtyVal;
      } else {
        notExecutedCount++;
      }

      const dateStr = formatBahiaDate(new Date(e.performedAt));
      if (!performanceByDate[dateStr]) {
        performanceByDate[dateStr] = { EXECUTED: 0, NOT_EXECUTED: 0, date: dateStr };
      }
      if (e.status === 'EXECUTED') {
        performanceByDate[dateStr].EXECUTED++;
      } else {
        performanceByDate[dateStr].NOT_EXECUTED++;
      }
    });

    // Convert performance graph map to sorted array
    const performanceHistory = Object.values(performanceByDate)
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-15); // limit to last 15 active days for neat charts

    return {
      user: {
        id: targetUser.id,
        name: targetUser.name,
        email: targetUser.email,
        role: targetUser.role,
        createdAt: targetUser.createdAt
      },
      metrics: {
        totalExecutions: allExecutions.length,
        executedCount,
        notExecutedCount,
        accuracyRate: allExecutions.length > 0 ? parseFloat(((executedCount / allExecutions.length) * 100).toFixed(1)) : 100,
        totalLubeQuantity
      },
      performanceHistory,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit)
      },
      activities
    };
  }
}

module.exports = new AuthService();
