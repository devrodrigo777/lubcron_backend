/**
 * Script de Higienização Inteligente de Tarefas Marcadas Retroativamente como EXECUTADA
 * 
 * Objetivo: Identificar e ajustar tarefas que foram indevidamente marcadas como EXECUTADA
 * devido ao bug do updateMany retroativo, preservando 100% das tarefas legítimas que possuem
 * correspondência com intervenções físicas reais (mesmo executadas com atraso/tolerância).
 * 
 * Uso:
 * 1. Simulação segura (Dry Run - nenhuma alteração no banco):
 *    node backend/scripts/healRetroactiveExecutedTasks.js
 * 
 * 2. Aplicação real das correções no banco:
 *    node backend/scripts/healRetroactiveExecutedTasks.js --fix
 */

const { prisma } = require('../config/db');

function getBahiaDateToday() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bahia',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

function getBahiaDateFromDate(d) {
  if (!d) return null;
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Bahia',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date(d));
  } catch (e) {
    return null;
  }
}

function parseDateToTimestamp(dateStr) {
  if (!dateStr) return 0;
  const parts = dateStr.split('-');
  if (parts.length < 3) return 0;
  return new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10), 12, 0, 0).getTime();
}

async function main() {
  const isFixMode = process.argv.includes('--fix');
  console.log(`================================================================================`);
  console.log(`[HealTasks] INICIANDO AUDITORIA E HIGIENIZAÇÃO DE TAREFAS RETROATIVAS`);
  console.log(`[HealTasks] MODO: ${isFixMode ? '>>> APLICAR CORREÇÕES NO BANCO (--fix) <<<' : 'SIMULAÇÃO PURA (DRY RUN - NENHUMA gravação será feita)'}`);
  console.log(`================================================================================\n`);

  const todayStr = getBahiaDateToday();
  const todayMs = parseDateToTimestamp(todayStr);

  // 1. Buscar todas as tarefas agendadas com status EXECUTADA
  const executedScheduledTasks = await prisma.scheduledTask.findMany({
    where: {
      status: 'EXECUTADA'
    },
    include: {
      point: {
        select: {
          id: true,
          name: true,
          intervalDays: true,
          frequencyDays: true
        }
      }
    },
    orderBy: {
      date: 'asc'
    }
  });

  console.log(`[HealTasks] Total de agendamentos no calendário com status "EXECUTADA": ${executedScheduledTasks.length}`);

  // 2. Buscar todas as intervenções físicas legítimas (Execution)
  const realExecutions = await prisma.execution.findMany({
    where: {
      status: { in: ['EXECUTED', 'EXECUTADA', 'CONFIRMADA', 'CONCLUIDA'] }
    },
    select: {
      id: true,
      pointId: true,
      tenantId: true,
      performedAt: true,
      technicianName: true,
      quantity: true
    },
    orderBy: {
      performedAt: 'asc'
    }
  });

  console.log(`[HealTasks] Total de intervenções reais de campo registradas (Execution): ${realExecutions.length}`);

  // Agrupar execuções reais por ponto
  const executionsByPoint = new Map();
  for (const exec of realExecutions) {
    if (!exec.pointId) continue;
    if (!executionsByPoint.has(exec.pointId)) {
      executionsByPoint.set(exec.pointId, []);
    }
    const dateStr = getBahiaDateFromDate(exec.performedAt);
    executionsByPoint.get(exec.pointId).push({
      id: exec.id,
      dateStr,
      timeMs: parseDateToTimestamp(dateStr),
      technicianName: exec.technicianName,
      quantity: exec.quantity
    });
  }

  // Agrupar tarefas agendadas EXECUTADAS por ponto
  const tasksByPoint = new Map();
  for (const task of executedScheduledTasks) {
    if (!tasksByPoint.has(task.pointId)) {
      tasksByPoint.set(task.pointId, []);
    }
    tasksByPoint.get(task.pointId).push(task);
  }

  let totalLegitimatePreserved = 0;
  const orphanTasksToHeal = [];

  // 3. Processar ponto a ponto com algoritmo de correspondência 1-para-1 com tolerância
  for (const [pointId, tasks] of tasksByPoint.entries()) {
    const executions = executionsByPoint.get(pointId) || [];
    const usedExecutionIds = new Set();
    const matchedTaskIds = new Set();

    // Passo A: Correspondência exata de data (task.date === exec.dateStr)
    for (const task of tasks) {
      const match = executions.find(e => !usedExecutionIds.has(e.id) && e.dateStr === task.date);
      if (match) {
        usedExecutionIds.add(match.id);
        matchedTaskIds.add(task.id);
        totalLegitimatePreserved++;
      }
    }

    // Passo B: Correspondência com tolerância para execuções realizadas com atraso/antecipação
    for (const task of tasks) {
      if (matchedTaskIds.has(task.id)) continue;

      const taskMs = parseDateToTimestamp(task.date);
      const freqDays = task.point?.frequencyDays || task.point?.intervalDays || 30;
      // Janela de tolerância dinâmica: até 50% da frequência do ponto (mínimo 3 dias, máximo 15 dias)
      const toleranceDays = Math.max(3, Math.min(15, Math.ceil(freqDays * 0.5)));
      const toleranceMs = toleranceDays * 86400000;

      // Buscar a execução real mais próxima dentro da janela de tolerância
      let closestExec = null;
      let minDiff = Infinity;

      for (const exec of executions) {
        if (usedExecutionIds.has(exec.id)) continue;
        const diff = Math.abs(exec.timeMs - taskMs);
        if (diff <= toleranceMs && diff < minDiff) {
          minDiff = diff;
          closestExec = exec;
        }
      }

      if (closestExec) {
        usedExecutionIds.add(closestExec.id);
        matchedTaskIds.add(task.id);
        totalLegitimatePreserved++;
      }
    }

    // Passo C: As tarefas restantes deste ponto são comprovadamente fantasmas (sem intervenção de campo)
    for (const task of tasks) {
      if (!matchedTaskIds.has(task.id)) {
        const taskMs = parseDateToTimestamp(task.date);
        const newStatus = taskMs < todayMs ? 'ATRASADA' : 'PENDENTE';
        orphanTasksToHeal.push({
          id: task.id,
          pointId: task.pointId,
          pointName: task.point?.name || 'Ponto sem nome',
          date: task.date,
          newStatus
        });
      }
    }
  }

  console.log(`\n================================================================================`);
  console.log(`[HealTasks] RESULTADO DA AUDITORIA:`);
  console.log(`- Tarefas EXECUTADAS legítimas PRESERVADAS: ${totalLegitimatePreserved}`);
  console.log(`- Tarefas FANTASMAS sem intervenção identificadas para correção: ${orphanTasksToHeal.length}`);
  console.log(`================================================================================\n`);

  if (orphanTasksToHeal.length > 0) {
    console.log(`Amostra das primeiras 15 inconsistências encontradas:`);
    orphanTasksToHeal.slice(0, 15).forEach((t, i) => {
      console.log(`  ${i + 1}. Ponto: "${t.pointName}" | Data: ${t.date} | Tarefa ID: ${t.id} -> Ajustar para: [${t.newStatus}]`);
    });

    if (isFixMode) {
      console.log(`\n[HealTasks] APLICANDO CORREÇÕES NO BANCO DE DADOS...`);
      let count = 0;
      for (const t of orphanTasksToHeal) {
        await prisma.scheduledTask.update({
          where: { id: t.id },
          data: { status: t.newStatus }
        });
        count++;
      }
      console.log(`[HealTasks] CONCLUÍDO COM SUCESSO: ${count} tarefas foram corrigidas.`);
    } else {
      console.log(`\n[HealTasks] >> NENHUMA ALTERAÇÃO gravada. Para efetivar, rode com: node backend/scripts/healRetroactiveExecutedTasks.js --fix <<`);
    }
  } else {
    console.log(`[HealTasks] Parabéns! Nenhuma inconsistência encontrada no banco.`);
  }

  await prisma.$disconnect();
}

main().catch(err => {
  console.error('[HealTasks] Erro fatal:', err);
  process.exit(1);
});
