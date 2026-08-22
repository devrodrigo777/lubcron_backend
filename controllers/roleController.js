const roleService = require('../services/roleService');

class RoleController {
  async getRoles(req, res) {
    try {
      const roles = await roleService.getAllRoles();
      return res.status(200).json({
        success: true,
        data: roles
      });
    } catch (err) {
      console.error('[RoleController] Erro ao buscar roles:', err);
      return res.status(500).json({
        success: false,
        message: err.message || 'Erro ao carregar lista de funções e permissões.'
      });
    }
  }

  async createRole(req, res) {
    try {
      const { name, code, description, permissions, color } = req.body;
      const created = await roleService.createRole({
        name,
        code,
        description,
        permissions,
        color
      });

      return res.status(201).json({
        success: true,
        message: `Função "${created.name}" criada com sucesso!`,
        data: created
      });
    } catch (err) {
      console.error('[RoleController] Erro ao criar role:', err);
      return res.status(400).json({
        success: false,
        message: err.message || 'Erro ao cadastrar nova função.'
      });
    }
  }

  async updateRole(req, res) {
    try {
      const { id } = req.params;
      const { name, description, permissions, color } = req.body;

      const updated = await roleService.updateRole(id, {
        name,
        description,
        permissions,
        color
      });

      return res.status(200).json({
        success: true,
        message: `Função "${updated.name}" atualizada com sucesso!`,
        data: updated
      });
    } catch (err) {
      console.error('[RoleController] Erro ao atualizar role:', err);
      return res.status(400).json({
        success: false,
        message: err.message || 'Erro ao atualizar dados da função.'
      });
    }
  }

  async deleteRole(req, res) {
    try {
      const { id } = req.params;
      const result = await roleService.deleteRole(id);

      return res.status(200).json({
        success: true,
        message: result.message
      });
    } catch (err) {
      console.error('[RoleController] Erro ao excluir role:', err);
      return res.status(400).json({
        success: false,
        message: err.message || 'Erro ao excluir função.'
      });
    }
  }

  async updateMatrix(req, res) {
    try {
      const matrixUpdates = req.body.matrix || req.body.roles || req.body;
      const updatedRoles = await roleService.updatePermissionsMatrix(matrixUpdates);

      return res.status(200).json({
        success: true,
        message: 'Matriz de permissões salva com sucesso para todas as funções!',
        data: updatedRoles
      });
    } catch (err) {
      console.error('[RoleController] Erro ao salvar matriz de permissões:', err);
      return res.status(400).json({
        success: false,
        message: err.message || 'Erro ao salvar matriz de permissões.'
      });
    }
  }

  async resetDefaults(req, res) {
    try {
      const roles = await roleService.resetToDefaults();
      return res.status(200).json({
        success: true,
        message: 'Permissões restauradas para os padrões do sistema.',
        data: roles
      });
    } catch (err) {
      console.error('[RoleController] Erro ao restaurar padrões:', err);
      return res.status(500).json({
        success: false,
        message: err.message || 'Erro ao restaurar padrões.'
      });
    }
  }
}

module.exports = new RoleController();
