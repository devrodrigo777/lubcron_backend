const fs = require('fs');
const path = require('path');
const { prisma } = require('../config/db');

const ROLES_FILE_PATH = path.join(__dirname, '../data/system_roles.json');

const ALL_PERMISSION_IDS = [
  'dashboard:view',
  'assets:view',
  'assets:create',
  'assets:edit',
  'assets:delete',
  'assets:import',
  'assets:export',
  'calendar:view',
  'calendar:reprogram',
  'calendar:cancel',
  'calendar:calibrate',
  'alerts:view',
  'alerts:create',
  'alerts:resolve',
  'lubricants:view',
  'lubricants:create',
  'lubricants:edit',
  'lubricants:delete',
  'lubricants:stock',
  'reports:view',
  'reports:plan',
  'reports:technical_planning',
  'reports:consumption',
  'reports:monthly_materials_consumption',
  'reports:trends',
  'reports:roi',
  'reports:temperatures',
  'reports:history',
  'reports:point_consumption_history',
  'reports:collective',
  'reports:deviations',
  'reports:deenergization',
  'reports:activity_performance_summary',
  'reports:tolerance',
  'reports:sustainability',
  'reports:export',
  'field:view',
  'field:execute',
  'field:delayed',
  'field:failure_reasons',
  'repository:view',
  'repository:upload',
  'repository:delete',
  'users:view',
  'users:manage_assets',
  'support:view',
  'support:create',
  'support:reply',
  'admin:view',
  'admin:edit'
];

const DEFAULT_SYSTEM_ROLES = [
  {
    id: 'role-admin',
    name: 'ADMINISTRADOR',
    code: 'ADMIN',
    description: 'Acesso irrestrito a todos os módulos, cadastros, relatórios e configurações do sistema.',
    isDefault: true,
    color: 'indigo',
    permissions: [...ALL_PERMISSION_IDS],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  },
  {
    id: 'role-technician',
    name: 'TÉCNICO DE LUBRIFICAÇÃO',
    code: 'TECHNICIAN',
    description: 'Focado na execução operacional de campo, apontamentos, registro de anomalias e consulta a manuais.',
    isDefault: true,
    color: 'amber',
    permissions: [
      'field:view',
      'field:execute',
      'field:delayed',
      'field:failure_reasons',
      'alerts:view',
      'alerts:create',
      'lubricants:view',
      'repository:view',
      'support:view',
      'support:create'
    ],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  },
  {
    id: 'role-supervisor',
    name: 'SUPERVISOR DE MANUTENÇÃO',
    code: 'SUPERVISOR',
    description: 'Supervisão integral de campo, planejamento operacional, aprovação de reprogramações e análise de relatórios.',
    isDefault: false,
    color: 'emerald',
    permissions: [
      'dashboard:view',
      'assets:view',
      'assets:create',
      'assets:edit',
      'calendar:view',
      'calendar:reprogram',
      'calendar:cancel',
      'calendar:calibrate',
      'alerts:view',
      'alerts:create',
      'alerts:resolve',
      'lubricants:view',
      'lubricants:create',
      'lubricants:edit',
      'lubricants:stock',
      'reports:view',
      'reports:plan',
      'reports:technical_planning',
      'reports:consumption',
      'reports:monthly_materials_consumption',
      'reports:trends',
      'reports:roi',
      'reports:temperatures',
      'reports:history',
      'reports:point_consumption_history',
      'reports:collective',
      'reports:deviations',
      'reports:deenergization',
      'reports:activity_performance_summary',
      'reports:tolerance',
      'reports:sustainability',
      'reports:export',
      'field:view',
      'field:execute',
      'field:delayed',
      'field:failure_reasons',
      'repository:view',
      'repository:upload',
      'users:view',
      'users:manage_assets',
      'support:view',
      'support:create',
      'support:reply'
    ],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  },
  {
    id: 'role-pcm',
    name: 'PLANEJADOR / PCM',
    code: 'PCM',
    description: 'Planejamento e controle de manutenção, reprogramações, calibração de rotas, consumo e ROI.',
    isDefault: false,
    color: 'blue',
    permissions: [
      'dashboard:view',
      'assets:view',
      'assets:create',
      'assets:edit',
      'assets:import',
      'assets:export',
      'calendar:view',
      'calendar:reprogram',
      'calendar:cancel',
      'calendar:calibrate',
      'lubricants:view',
      'reports:view',
      'reports:plan',
      'reports:technical_planning',
      'reports:consumption',
      'reports:monthly_materials_consumption',
      'reports:trends',
      'reports:roi',
      'reports:temperatures',
      'reports:history',
      'reports:point_consumption_history',
      'reports:collective',
      'reports:deviations',
      'reports:deenergization',
      'reports:activity_performance_summary',
      'reports:tolerance',
      'reports:sustainability',
      'reports:export',
      'repository:view',
      'repository:upload',
      'support:view',
      'support:create'
    ],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  },
  {
    id: 'role-inspector',
    name: 'INSPETOR DE LUBRIFICAÇÃO',
    code: 'INSPECTOR',
    description: 'Inspeções sensitivas, registro e tratamento de anomalias térmicas/vibracionais e checagens.',
    isDefault: false,
    color: 'purple',
    permissions: [
      'dashboard:view',
      'assets:view',
      'alerts:view',
      'alerts:create',
      'alerts:resolve',
      'lubricants:view',
      'field:view',
      'field:execute',
      'repository:view',
      'support:view',
      'support:create'
    ],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  }
];

class RoleService {
  constructor() {
    this._ensureFileExists();
  }

  _ensureFileExists() {
    try {
      const dataDir = path.dirname(ROLES_FILE_PATH);
      if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
      }
      if (!fs.existsSync(ROLES_FILE_PATH)) {
        fs.writeFileSync(ROLES_FILE_PATH, JSON.stringify(DEFAULT_SYSTEM_ROLES, null, 2), 'utf-8');
      }
    } catch (e) {
      console.error('[RoleService] Erro ao inicializar arquivo de roles:', e);
    }
  }

  _readRoles() {
    this._ensureFileExists();
    try {
      if (fs.existsSync(ROLES_FILE_PATH)) {
        const raw = fs.readFileSync(ROLES_FILE_PATH, 'utf-8');
        const list = JSON.parse(raw);
        if (Array.isArray(list) && list.length > 0) {
          return list;
        }
      }
    } catch (e) {
      console.error('[RoleService] Erro ao ler roles do arquivo:', e);
    }
    return DEFAULT_SYSTEM_ROLES;
  }

  _saveRoles(roles) {
    this._ensureFileExists();
    try {
      fs.writeFileSync(ROLES_FILE_PATH, JSON.stringify(roles, null, 2), 'utf-8');
      return true;
    } catch (e) {
      console.error('[RoleService] Erro ao salvar roles no arquivo:', e);
      return false;
    }
  }

  /**
   * Retorna todas as roles cadastradas com a contagem de usuários vinculados
   */
  async getAllRoles() {
    const roles = this._readRoles();

    // Query user counts per role from database
    try {
      const users = await prisma.user.findMany({
        select: { role: true }
      });
      const counts = {};
      users.forEach(u => {
        const r = (u.role || '').toUpperCase();
        counts[r] = (counts[r] || 0) + 1;
      });

      return roles.map(role => ({
        ...role,
        userCount: counts[role.code.toUpperCase()] || 0
      }));
    } catch (e) {
      return roles.map(role => ({ ...role, userCount: 0 }));
    }
  }

  /**
   * Retorna uma role específica por ID ou CODE
   */
  async getRoleByIdOrCode(idOrCode) {
    const roles = this._readRoles();
    const search = idOrCode.toLowerCase();
    return roles.find(r => r.id.toLowerCase() === search || r.code.toLowerCase() === search) || null;
  }

  /**
   * Cria uma nova Role customizada
   */
  async createRole(data) {
    const { name, code, description, permissions, color } = data;

    if (!name || !code) {
      throw new Error('O nome e o código identificador da função são obrigatórios.');
    }

    const cleanCode = code.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    const roles = this._readRoles();

    // Check if code already exists
    if (roles.some(r => r.code.toUpperCase() === cleanCode)) {
      throw new Error(`Já existe uma função cadastrada com o código identificador "${cleanCode}".`);
    }

    const newRole = {
      id: `role-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      name: name.trim().toUpperCase(),
      code: cleanCode,
      description: description ? description.trim() : '',
      isDefault: false,
      color: color || 'indigo',
      permissions: Array.isArray(permissions) 
        ? permissions 
        : (typeof permissions === 'string' ? permissions.split(',').filter(Boolean) : []),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    roles.push(newRole);
    this._saveRoles(roles);

    return newRole;
  }

  /**
   * Atualiza uma Role existente
   */
  async updateRole(id, data) {
    const roles = this._readRoles();
    const index = roles.findIndex(r => r.id === id);

    if (index === -1) {
      throw new Error('Função / Perfil não encontrado para atualização.');
    }

    const existing = roles[index];
    const updateData = { ...existing };

    if (data.name !== undefined) updateData.name = data.name.trim().toUpperCase();
    if (data.description !== undefined) updateData.description = data.description.trim();
    if (data.color !== undefined) updateData.color = data.color;
    if (data.permissions !== undefined) {
      updateData.permissions = Array.isArray(data.permissions)
        ? data.permissions
        : (typeof data.permissions === 'string' ? data.permissions.split(',').filter(Boolean) : []);
    }

    updateData.updatedAt = new Date().toISOString();
    roles[index] = updateData;
    this._saveRoles(roles);

    return updateData;
  }

  /**
   * Exclui uma Role customizada
   */
  async deleteRole(id) {
    const roles = this._readRoles();
    const role = roles.find(r => r.id === id);

    if (!role) {
      throw new Error('Função não encontrada para exclusão.');
    }

    if (role.isDefault || role.code === 'ADMIN' || role.code === 'TECHNICIAN') {
      throw new Error('As funções padrão nativas do sistema (ADMIN e TECHNICIAN) não podem ser excluídas.');
    }

    // Check if there are users using this role
    try {
      const userCount = await prisma.user.count({
        where: { role: role.code }
      });
      if (userCount > 0) {
        throw new Error(`Não é possível excluir esta função porque existem ${userCount} usuário(s) vinculado(s) a ela. Realoque os usuários primeiro.`);
      }
    } catch (e) {
      // ignore
    }

    const filtered = roles.filter(r => r.id !== id);
    this._saveRoles(filtered);

    return { success: true, message: `Função "${role.name}" removida com sucesso.` };
  }

  /**
   * Salva a matriz de permissões em lote para todas as roles
   */
  async updatePermissionsMatrix(matrixUpdates) {
    // matrixUpdates can be:
    // 1. Array of { id or code, permissions }
    // 2. Object { [roleId]: string[] }
    const roles = this._readRoles();

    if (Array.isArray(matrixUpdates)) {
      matrixUpdates.forEach(item => {
        const role = roles.find(r => r.id === item.id || r.code === item.code);
        if (role) {
          role.permissions = Array.isArray(item.permissions) 
            ? item.permissions 
            : (typeof item.permissions === 'string' ? item.permissions.split(',').filter(Boolean) : []);
          role.updatedAt = new Date().toISOString();
        }
      });
    } else if (typeof matrixUpdates === 'object' && matrixUpdates !== null) {
      Object.entries(matrixUpdates).forEach(([roleId, perms]) => {
        const role = roles.find(r => r.id === roleId || r.code === roleId);
        if (role) {
          role.permissions = Array.isArray(perms) 
            ? perms 
            : (typeof perms === 'string' ? perms.split(',').filter(Boolean) : []);
          role.updatedAt = new Date().toISOString();
        }
      });
    }

    this._saveRoles(roles);
    return await this.getAllRoles();
  }

  /**
   * Restaura todas as permissões para o padrão de fábrica
   */
  async resetToDefaults() {
    this._saveRoles(DEFAULT_SYSTEM_ROLES);
    return await this.getAllRoles();
  }
}

module.exports = new RoleService();
