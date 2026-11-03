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

async function main() {
  const isFixMode = process.argv.includes('--fix');
  console.log(`[HealTasks] Iniciando verificação de tarefas marcadas indevidamente como EXECUTADA...`);
  console.log(`[HealTasks] Modo: ${isFixMode ? 'APLICAR CORREÇÕES (--fix)' : 'SIMULAÇÃO (DRY RUN - use --fix para aplicar)'}`);

  const todayStr = getBahiaDateToday();

  // Buscar todas as scheduledTasks marcadas como EXECUTADA
  const executedTasks = await prisma.scheduledTask.findMany({
    where: {
      status: 'EXECUTADA'
    },
    include: {
      point: {
        select: {
          id: true,
          name: true
        }
      }
    }
  });

  console.log(`[HealTasks] Encontradas ${executedTasks.length} tarefas com status EXECUTADA no banco.`);

  // Buscar todas as execuções reais com status de sucesso
  const executions = await prisma.execution.findMany({
    where: {
      status: { in: ['EXECUTED', 'EXECUTADA', 'CONFIRMADA', 'CONCLUIDA'] }
    },
    select: {
      id: true,
      pointId: true,
      performedAt: true
    }
  });

  // Mapear conjunto de chaves pointId_date que realmente tiveram execução física
  const realExecutionKeys = new Set();
  for (const exec of executions) {
    const dStr = getBahiaDateFromDate(exec.performedAt);
    if (dStr && exec.pointId) {
      realExecutionKeys.add(`${exec.pointId}_${dStr}`);
    }
  }

  console.log(`[HealTasks] Encontradas ${executions.length} execuções reais no banco mapeando ${realExecutionKeys.size} intervenções por ponto/data.`);

  const invalidTasks = [];

  for (const task of executedTasks) {
    const key = `${task.pointId}_${task.date}`;
    if (!realExecutionKeys.has(key)) {
      const newStatus = task.date < todayStr ? 'ATRASADA' : 'PENDENTE';
      invalidTasks.push({
        id: task.id,
        pointId: task.pointId,
        pointName: task.point?.name || 'Ponto',
        date: task.date,
        newStatus
      });
    }
  }

  console.log(`[HealTasks] Total de tarefas que estavam como EXECUTADA SEM execução real: ${invalidTasks.length}`);

  if (invalidTasks.length > 0) {
    console.log(`\nExemplos das primeiras 10 inconsistências encontradas:`);
    invalidTasks.slice(0, 10).forEach(t => {
      console.log(`- Tarefa ID ${t.id} | Ponto: ${t.pointName} (${t.pointId}) | Data: ${t.date} -> Novo status: ${t.newStatus}`);
    });

    if (isFixMode) {
      console.log(`\n[HealTasks] Aplicando correções no banco...`);
      let updatedCount = 0;
      for (const t of invalidTasks) {
        await prisma.scheduledTask.update({
          where: { id: t.id },
          data: { status: t.newStatus }
        });
        updatedCount++;
      }
      console.log(`[HealTasks] Sucesso! ${updatedCount} tarefas foram corrigidas.`);
    } else {
      console.log(`\n[HealTasks] Nenhuma alteração foi realizada. Para efetivar a correção, execute: node backend/scripts/healRetroactiveExecutedTasks.js --fix`);
    }
  } else {
    console.log(`[HealTasks] Nenhuma inconsistência encontrada.`);
  }

  await prisma.$disconnect();
}

main().catch(err => {
  console.error('[HealTasks] Erro fatal:', err);
  process.exit(1);
});
