const executionService = require('../services/executionService');
const cache = require('../utils/cache');
const { saveBase64Image } = require('../utils/uploadHelper');

function invalidateExecutionCache(tenantId) {
  cache.delByPrefix(`${tenantId}:executions:`);
}

class ExecutionController {
  /**
   * Registers a task execution (lubrication performed or failed).
   */
  async record(req, res, next) {
    try {
      const companyId = req.user.companyId || req.user.tenantId;
      const photoUrl = await saveBase64Image(req.body.photoUrl, companyId);

      const payload = {
        pointId: req.body.pointId,
        tenantId: req.user.tenantId,
        status: req.body.status || 'EXECUTED',
        failureReason: req.body.failureReason,
        photoUrl: photoUrl,
        technicianName: req.user.name,
        technicianId: req.user.id,
        quantity: req.body.quantity || '10g',
        duration: req.body.duration || 15,
        temperature: req.body.temperature,
        wasDeenergized: req.body.wasDeenergized,
        deenergizationJustification: req.body.deenergizationJustification,
        wasteQuantity: req.body.wasteQuantity,
        wasteUnitPrice: req.body.wasteUnitPrice,
        scheduledDate: req.body.scheduledDate,
        performedAt: req.body.performedAt,
        serviceType: req.body.serviceType || req.body.activityType,
        activityType: req.body.activityType || req.body.serviceType,
        unitPrice: req.body.unitPrice ?? req.body.pricePerUnit,
        pricePerUnit: req.body.pricePerUnit ?? req.body.unitPrice,
        manufacturer: req.body.manufacturer,
        quantityUnit: req.body.quantityUnit || req.body.lubricantUnit || req.body.complementUnit,
        lubricantUnit: req.body.lubricantUnit || req.body.complementUnit || req.body.quantityUnit,
        lubricantName: req.body.lubricantName,
        complementQuantity: req.body.complementQuantity,
        complementUnit: req.body.complementUnit,
        wasComplemented: req.body.wasComplemented,
        taskId: req.body.taskId
      };

      if (!payload.pointId) {
        return res.status(400).json({
          success: false,
          message: 'Parâmetro obrigatório pointId ausente na requisição.'
        });
      }

      const execution = await executionService.recordExecution(payload);
      invalidateExecutionCache(payload.tenantId);
      res.status(201).json({
        success: true,
        message: 'Atividade de execução de rota de manutenção registrada!',
        execution
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Safe registration of a rescheduling/reprogramming or task cancellation action.
   */
  async recordAction(req, res, next) {
    try {
      const payload = {
        pointId: req.body.pointId,
        pointName: req.body.pointName,
        equipmentName: req.body.equipmentName,
        areaName: req.body.areaName,
        osNumber: req.body.osNumber,
        actionType: req.body.actionType, // 'CANCEL' or 'REPROGRAM'
        reasonCategory: req.body.reasonCategory,
        customReason: req.body.customReason,
        originalDueDate: req.body.originalDueDate,
        newDueDate: req.body.newDueDate,
        technicianName: req.user.name,
        technicianId: req.user.id,
        tenantId: req.user.tenantId
      };

      if (!payload.pointId || !payload.actionType) {
        return res.status(400).json({
          success: false,
          message: 'Os campos obrigatórios pointId e actionType estão ausentes.'
        });
      }

      const action = await executionService.recordTaskAction(payload);
      invalidateExecutionCache(payload.tenantId);
      res.status(201).json({
        success: true,
        message: 'Ação sobre a tarefa cadastrada com sucesso!',
        action
      });
    } catch (err) {
      next(err);
    }
  }

  async getTaskActions(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const { date, startDate, endDate } = req.query;
      const cacheKey = `${tenantId}:executions:task-actions:${date || 'all'}:${startDate || 'all'}:${endDate || 'all'}`;
      const cachedData = cache.get(cacheKey);
      if (cachedData) {
        return res.status(200).json({
          success: true,
          data: cachedData
        });
      }

      const actions = await executionService.getTaskActions(tenantId, date, startDate, endDate);
      cache.set(cacheKey, actions, 180); // 3 minutes TTL

      res.status(200).json({
        success: true,
        data: actions
      });
    } catch (err) {
      next(err);
    }
  }

  async getScheduledTasks(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const { startDate, endDate } = req.query;
      const cacheKey = `${tenantId}:executions:scheduled-tasks:${startDate || 'all'}:${endDate || 'all'}`;
      const cachedData = cache.get(cacheKey);
      if (cachedData) {
        return res.status(200).json({
          success: true,
          data: cachedData
        });
      }

      const tasks = await executionService.getScheduledTasks(tenantId, { startDate, endDate });
      cache.set(cacheKey, tasks, 180); // 3 minutes TTL

      res.status(200).json({
        success: true,
        data: tasks
      });
    } catch (err) {
      next(err);
    }
  }

  async createScheduledTask(req, res, next) {
    try {
      const payload = {
        pointId: req.body.pointId,
        date: req.body.date,
        status: req.body.status || 'PENDENTE',
        tenantId: req.user.tenantId
      };
      if (!payload.pointId || !payload.date) {
        return res.status(400).json({
          success: false,
          message: 'Parâmetros obrigatórios pointId e date ausentes na requisição.'
        });
      }
      const task = await executionService.createScheduledTask(payload);
      invalidateExecutionCache(payload.tenantId);
      res.status(201).json({
        success: true,
        message: 'Tarefa agendada criada com sucesso com status PENDENTE!',
        task
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Retrieves log histories with full filter pagination support.
   */
  async getHistory(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const { limit, startDate, endDate } = req.query;
      const cacheKey = `${tenantId}:executions:history:${limit || 'default'}:${startDate || 'all'}:${endDate || 'all'}`;
      const cachedData = cache.get(cacheKey);
      if (cachedData) {
        return res.status(200).json({
          success: true,
          count: cachedData.length,
          logs: cachedData
        });
      }

      const logs = await executionService.getExecutionLogs(tenantId, limit, startDate, endDate);
      cache.set(cacheKey, logs, 180); // 3 minutes TTL

      res.status(200).json({
        success: true,
        count: logs.length,
        logs
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Retrieves lightweight log histories for fast loading of dashboards and calendars.
   */
  async getHistoryLight(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const { limit, startDate, endDate, pointId } = req.query;
      const cacheKey = `${tenantId}:executions:history-light:${pointId || 'all'}:${limit || 'default'}:${startDate || 'all'}:${endDate || 'all'}`;
      const cachedData = cache.get(cacheKey);
      if (cachedData) {
        return res.status(200).json({
          success: true,
          count: cachedData.length,
          logs: cachedData
        });
      }

      const logs = await executionService.getExecutionLogsLight(tenantId, limit || 5000, startDate, endDate, pointId);
      cache.set(cacheKey, logs, 180); // 3 minutes TTL

      res.status(200).json({
        success: true,
        count: logs.length,
        logs
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Raw high performance telemetry polling handler for IoT terminals.
   */
  async queryTelemetry(req, res, next) {
    try {
      const { pointId } = req.params;
      const { tenantId } = req.user;

      if (!pointId) {
        return res.status(400).json({
          success: false,
          message: 'Parâmetro pointId é obrigatório na rota.'
        });
      }

      const telemetryLogs = await executionService.queryIoTTelemetry(pointId, tenantId);
      res.status(200).json({
        success: true,
        connection: 'PG Native Pool',
        pointId,
        history: telemetryLogs
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Retrieves light, database-aggregated dashboard statistics.
   */
  async getDashboard(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const cacheKey = `${tenantId}:executions:dashboard`;
      const cachedData = cache.get(cacheKey);
      if (cachedData) {
        return res.status(200).json({
          success: true,
          data: cachedData
        });
      }

      const stats = await executionService.getDashboardMetrics(tenantId);
      cache.set(cacheKey, stats, 60); // 1 minute TTL

      res.status(200).json({
        success: true,
        data: stats
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Retrieves paginated, on-demand execution history logs.
   */
  async getHistoryPaginated(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const cacheKey = `${tenantId}:executions:history-paginated:${JSON.stringify(req.query)}`;
      const cachedData = cache.get(cacheKey);
      if (cachedData) {
        return res.status(200).json({
          success: true,
          ...cachedData
        });
      }

      const result = await executionService.getHistoryPaginated(tenantId, req.query);
      cache.set(cacheKey, result, 120); // 2 minutes TTL

      res.status(200).json({
        success: true,
        ...result
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Retrieves paginated delayed tasks.
   */
  async getDelayedTasksPaginated(req, res, next) {
    try {
      const tenantId = req.user.tenantId;
      const { page, limit, search, areaId } = req.query;
      const cacheKey = `${tenantId}:executions:delayed-paginated:${page || '1'}:${limit || '10'}:${search || 'none'}:${areaId || 'all'}`;
      const cachedData = cache.get(cacheKey);
      if (cachedData) {
        return res.status(200).json({
          success: true,
          ...cachedData
        });
      }

      const result = await executionService.getDelayedTasksPaginated(tenantId, { page, limit, search, areaId });
      cache.set(cacheKey, result, 120); // 2 minutes TTL

      res.status(200).json({
        success: true,
        ...result
      });
    } catch (err) {
      next(err);
    }
  }
}

module.exports = new ExecutionController();
