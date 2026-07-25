const { prisma } = require('../config/db');

class SupportService {
  /**
   * Safe support ticket registration in database.
   */
  async createTicket(payload) {
    const { subject, message, userId, tenantId } = payload;
    
    return await prisma.supportTicket.create({
      data: {
        subject,
        message,
        userId,
        tenantId,
        status: 'OPEN'
      },
      include: {
        user: true,
        tenant: true
      }
    });
  }

  /**
   * Retrieves active tickets under tenant context.
   */
  async getTenantTickets(tenantId) {
    return await prisma.supportTicket.findMany({
      where: { tenantId },
      include: {
        user: true,
        tenant: true
      },
      orderBy: {
        createdAt: 'desc'
      }
    });
  }

  /**
   * Retrieves all active tickets across all tenants (for SUPER admin).
   */
  async getAllTickets() {
    return await prisma.supportTicket.findMany({
      include: {
        user: true,
        tenant: true
      },
      orderBy: {
        createdAt: 'desc'
      }
    });
  }
}

module.exports = new SupportService();
