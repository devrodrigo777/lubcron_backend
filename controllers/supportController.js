const supportService = require('../services/supportService');

class SupportController {
  /**
   * Registers a support ticket into the persistent database.
   */
  async createTicket(req, res, next) {
    try {
      const payload = {
        subject: req.body.subject,
        message: req.body.message,
        userId: req.user.id,
        tenantId: req.user.tenantId
      };

      if (!payload.subject || !payload.message) {
        return res.status(400).json({
          success: false,
          message: 'Os campos assunto e mensagem são obrigatórios.'
        });
      }

      const ticket = await supportService.createTicket(payload);
      res.status(201).json({
        success: true,
        message: 'Tíquete registrado com sucesso!',
        ticket
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Safe fetch all logged tickets inside user tenant isolation context.
   */
  async listTickets(req, res, next) {
    try {
      let tickets;
      if (req.user.role === 'SUPER') {
        tickets = await supportService.getAllTickets();
      } else {
        const tenantId = req.user.tenantId;
        tickets = await supportService.getTenantTickets(tenantId);
      }
      res.status(200).json({
        success: true,
        count: tickets.length,
        tickets
      });
    } catch (err) {
      next(err);
    }
  }
}

module.exports = new SupportController();
