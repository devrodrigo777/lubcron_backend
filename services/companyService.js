const { prisma } = require('../config/db');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');

class CompanyService {
  /**
   * Registers a new tenant and automatically provisions an isolated administration user
   * with the custom secure password or fallback "supervisor", pre-hashed.
   */
  async createTenantWithAdmin(name, companyId, password) {
    if (!name || !companyId) {
      throw new Error('Os campos de nome e ID (Slug) da nova empresa são obrigatórios.');
    }

    const cleanCompanyId = companyId.trim().toLowerCase();

    // 1. Prevent duplicate slugs/company IDs
    const existingTenant = await prisma.tenant.findUnique({
      where: { companyId: cleanCompanyId }
    });

    if (existingTenant) {
      throw new Error(`O ID de empresa (slug) "${cleanCompanyId}" já está cadastrado no software.`);
    }

    // Provision dedicated uploads directory for the company
    try {
      const companyUploadDir = path.join(__dirname, '../uploads', cleanCompanyId);
      if (!fs.existsSync(companyUploadDir)) {
        fs.mkdirSync(companyUploadDir, { recursive: true });
        console.log(`[CompanyService] Created dedicated uploads folder: /uploads/${cleanCompanyId}`);
      }
    } catch (fsErr) {
      console.error('[CompanyService] Error creating upload folder:', fsErr);
    }

    // 2. Create tenant inside Postgres
    return await prisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({
        data: {
          name,
          companyId: cleanCompanyId
        }
      });

      // 3. Encrypt the password securely
      const finalPassword = password || 'supervisor';
      const hashedPassword = await bcrypt.hash(finalPassword, 10);

      // 4. Create isolated administrator user for the company
      const adminEmail = `admin@${cleanCompanyId}.com`;
      const adminUser = await tx.user.create({
        data: {
          email: adminEmail,
          username: 'admin',
          name: `ADM ${name}`,
          password: hashedPassword,
          role: 'ADMIN',
          tenantId: tenant.id
        }
      });

      // 4.5. Create default service types for the company (LUBRIFICACAO, TROCA, CHECAGEM)
      await tx.serviceType.create({
        data: { id: 'LUBRIFICACAO', name: 'Lubrifica\u00e7\u00e3o', tenantId: tenant.id }
      });
      await tx.serviceType.create({
        data: { id: 'TROCA', name: 'Troca de \u00d3leo', tenantId: tenant.id }
      });
      await tx.serviceType.create({
        data: { id: 'CHECAGEM', name: 'Inspe\u00e7\u00e3o de N\u00edvel', tenantId: tenant.id }
      });
      await tx.serviceType.create({
        data: { id: 'LIMPEZA', name: 'Limpeza', tenantId: tenant.id }
      });

      // 4.6. Create default service conditions for the company (as they were)
      const defaultConditions = [
        'Dificuldade de acesso ao item',
        'Equipamento sem tag',
        'Sem furo no pino graxeiro',
        'Sem acesso',
        'Local inseguro',
        'Necessidade de plataforma'
      ];
      for (const desc of defaultConditions) {
        await tx.serviceCondition.create({
          data: {
            description: desc,
            tenantId: tenant.id
          }
        });
      }

      return {
        tenant,
        adminUser: {
          id: adminUser.id,
          email: adminUser.email,
          username: adminUser.username,
          name: adminUser.name,
          role: adminUser.role
        }
      };
    });
  }

  /**
   * Safe retrieval of all registered company tenants.
   */
  async getTenantsList() {
    return await prisma.tenant.findMany({
      orderBy: { createdAt: 'desc' }
    });
  }

  /**
   * Updates an existing corporate tenant.
   */
  async updateTenant(tenantId, data) {
    const { name, companyId, notificationRules, shiftScheduleOnExecution, operatingDays, tolerancePolicy } = data;
    const updateData = {};

    if (name !== undefined) updateData.name = name;
    if (shiftScheduleOnExecution !== undefined) updateData.shiftScheduleOnExecution = shiftScheduleOnExecution;
    if (notificationRules !== undefined) {
      updateData.notificationRules = typeof notificationRules === 'string' ? notificationRules : JSON.stringify(notificationRules);
    }
    if (operatingDays !== undefined) {
      updateData.operatingDays = typeof operatingDays === 'string' ? operatingDays : JSON.stringify(operatingDays);
    }
    if (tolerancePolicy !== undefined) {
      updateData.tolerancePolicy = typeof tolerancePolicy === 'string' ? tolerancePolicy : JSON.stringify(tolerancePolicy);
    }

    if (companyId !== undefined) {
      const cleanCompanyId = companyId.trim().toLowerCase();
      const existing = await prisma.tenant.findUnique({
        where: { companyId: cleanCompanyId }
      });
      if (existing && existing.id !== tenantId) {
        throw new Error(`O ID de empresa (slug) "${cleanCompanyId}" já está cadastrado.`);
      }
      updateData.companyId = cleanCompanyId;
    }

    return await prisma.tenant.update({
      where: { id: tenantId },
      data: updateData
    });
  }

  /**
   * Delete a company tenant and all of its cascading parameters
   */
  async deleteTenant(tenantId) {
    return await prisma.tenant.delete({
      where: { id: tenantId }
    });
  }

  /**
   * Safe retrieval of all users belonging to a company client.
   */
  async getUsersByTenant(tenantId) {
    const users = await prisma.user.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'desc' }
    });
    
    return users.map(user => ({
      id: user.id,
      email: user.email,
      username: user.username,
      name: user.name,
      role: user.role,
      permissions: user.permissions,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt
    }));
  }

  /**
   * Adds a brand new operational/administrative user to an isolated company client.
   */
  async createTenantUser(tenantId, payload) {
    const { name, email, username, password, role, permissions } = payload;
    if (!name || !email || !password) {
      throw new Error('Nome, email e senha são obrigatórios para novos usuários.');
    }

    const cleanedEmail = email.trim().toLowerCase();
    const existing = await prisma.user.findUnique({
      where: { email: cleanedEmail }
    });

    if (existing) {
      throw new Error(`O email ${cleanedEmail} já está associado a outro usuário no software.`);
    }

    // role SUPER not allowed to be created:
    if (role === 'SUPER') {
      throw new Error(`Acesso negado para esse tipo de cadastro.`);
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const newUser = await prisma.user.create({
      data: {
        name,
        email: cleanedEmail,
        username: username || email.split('@')[0],
        password: hashedPassword,
        role: role || 'TECHNICIAN',
        permissions: permissions || '',
        tenantId
      }
    });

    // Simple notification dispatch
    await prisma.notification.create({
      data: {
        tenantId,
        title: 'Novo Usuário Cadastrado',
        message: `O colaborador "${name}" foi cadastrado no software com a função de ${role === 'ADMIN' ? 'Administrador' : (role === 'SUPER' ? 'Suporte' : 'Técnico de Lubrificação')}.`,
        type: 'USERS'
      }
    }).catch(err => console.error('Erro ao gerar notificação de criação de usuário:', err));

    return newUser;
  }

  /**
   * Updates an existing user within an isolated company client, supporting password renewals.
   */
  async updateTenantUser(tenantId, userId, payload) {
    const { name, email, username, password, role, permissions } = payload;

    const existingUser = await prisma.user.findFirst({
      where: { id: userId, tenantId }
    });

    if (!existingUser) {
      throw new Error('Usuário de empresa não localizado no software.');
    }

    const updateData = {};
    if (name !== undefined) updateData.name = name;
    if (email !== undefined) {
      const cleanedEmail = email.trim().toLowerCase();
      if (cleanedEmail !== existingUser.email) {
        const emailCheck = await prisma.user.findUnique({
          where: { email: cleanedEmail }
        });
        if (emailCheck) {
          throw new Error(`O email ${cleanedEmail} já está em uso por outro usuário.`);
        }
        updateData.email = cleanedEmail;
      }
    }
    if (username !== undefined) updateData.username = username;
    if (role !== undefined) updateData.role = role;
    if (permissions !== undefined) updateData.permissions = permissions;

    if (password && password.trim() !== '') {
      updateData.password = await bcrypt.hash(password, 10);
    }

    return await prisma.user.update({
      where: { id: userId },
      data: updateData
    });
  }

  /**
   * Revokes user access by deleting the profile from the company client.
   */
  async deleteTenantUser(tenantId, userId) {
    const existingUser = await prisma.user.findFirst({
      where: { id: userId, tenantId }
    });

    if (!existingUser) {
      throw new Error('Usuário não localizado para exclusão.');
    }

    return await prisma.user.delete({
      where: { id: userId }
    });
  }

  async getTenantConfig(tenantId) {
    return await prisma.tenant.findUnique({
      where: { id: tenantId },
      include: {
        holidays: true
      }
    });
  }

  async addHoliday(tenantId, date, description) {
    if (!tenantId || !date || !description) {
      throw new Error('Tenant ID, data e descrição são obrigatórios para registrar um feriado.');
    }
    return await prisma.holiday.create({
      data: {
        tenantId,
        date,
        description
      }
    });
  }

  async removeHoliday(holidayId) {
    if (!holidayId) {
      throw new Error('ID do feriado é obrigatório para exclusão.');
    }
    return await prisma.holiday.delete({
      where: { id: holidayId }
    });
  }

  async getGlobalUpdates() {
    try {
      const updates = await prisma.globalUpdate.findMany({
        orderBy: { createdAt: 'desc' }
      });

      if (updates.length === 0) {
        const initialUpdates = [
          {
            title: 'Melhorias no Algoritmo de Sincronização Offline',
            content: 'Otimizamos a sincronização automática de dados ao restabelecer a internet. O aplicativo agora sincroniza em segundo plano sem travar a navegação e avisa em formato de toast discretos.',
            type: 'improvement',
            author: 'Sistema Lubcron'
          },
          {
            title: 'Notificações Push Re-desenhadas',
            content: 'As notificações para o aplicativo móvel do técnico foram re-desenhadas e agrupadas por prioridade de urgência para evitar poluição visual. Corrigimos também as notificações duplicadas no cron job.',
            type: 'fix',
            author: 'Sistema Lubcron'
          },
          {
            title: 'Módulo de Gestão de Lubrificantes e Transações',
            content: 'Lançamos um novo módulo de histórico de movimentações e controle de estoque de lubrificantes. É possível gerenciar compras, entradas e saídas de produtos com relatórios consolidados em PDF.',
            type: 'update',
            author: 'Sistema Lubcron'
          }
        ];

        for (const item of initialUpdates) {
          await prisma.globalUpdate.create({ data: item });
        }

        return await prisma.globalUpdate.findMany({
          orderBy: { createdAt: 'desc' }
        });
      }

      return updates;
    } catch (err) {
      console.error('[CompanyService] Erro ao buscar atualizações globais:', err.message);
      return [];
    }
  }

  async addGlobalUpdate({ title, content, type, author }) {
    if (!title || !content) {
      throw new Error('Título e conteúdo são obrigatórios para publicar uma nova melhoria.');
    }
    const created = await prisma.globalUpdate.create({
      data: {
        title,
        content,
        type: type || 'improvement',
        author: author || 'Administrador Global'
      }
    });

    try {
      const notificationService = require('./notificationService');
      notificationService.sendPushNotification(
        `Nova Melhoria Publicada: ${title}`,
        content.length > 100 ? content.substring(0, 100) + '...' : content,
        { targetAudience: 'ALL' }
      ).catch(() => {});
    } catch (e) {}

    return created;
  }

  async deleteGlobalUpdate(id) {
    if (!id) {
      throw new Error('ID da melhoria é obrigatório para exclusão.');
    }
    return await prisma.globalUpdate.delete({
      where: { id }
    });
  }
}

module.exports = new CompanyService();

