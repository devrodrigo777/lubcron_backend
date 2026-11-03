const test = require('node:test');
const assert = require('node:assert/strict');

function parseDateToTimestamp(dateStr) {
  if (!dateStr) return 0;
  const parts = dateStr.split('-');
  return new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10), 12, 0, 0).getTime();
}

function matchExecutionsToTasks(scheduledTasks, realExecutions, frequencyDays = 7) {
  const usedExecutionIds = new Set();
  const matchedTaskIds = new Set();
  const orphanTaskIds = new Set();

  // 1. Match exato
  for (const task of scheduledTasks) {
    const match = realExecutions.find(e => !usedExecutionIds.has(e.id) && e.date === task.date);
    if (match) {
      usedExecutionIds.add(match.id);
      matchedTaskIds.add(task.id);
    }
  }

  // 2. Match com tolerância (até 50% da frequência, mín 3 dias)
  const toleranceDays = Math.max(3, Math.min(15, Math.ceil(frequencyDays * 0.5)));
  const toleranceMs = toleranceDays * 86400000;

  for (const task of scheduledTasks) {
    if (matchedTaskIds.has(task.id)) continue;
    const taskMs = parseDateToTimestamp(task.date);

    let closestExec = null;
    let minDiff = Infinity;

    for (const exec of realExecutions) {
      if (usedExecutionIds.has(exec.id)) continue;
      const execMs = parseDateToTimestamp(exec.date);
      const diff = Math.abs(execMs - taskMs);
      if (diff <= toleranceMs && diff < minDiff) {
        minDiff = diff;
        closestExec = exec;
      }
    }

    if (closestExec) {
      usedExecutionIds.add(closestExec.id);
      matchedTaskIds.add(task.id);
    } else {
      orphanTaskIds.add(task.id);
    }
  }

  return { matchedTaskIds, orphanTaskIds };
}

test('Tolerância 1-para-1: Tarefa executada com 2 dias de atraso legítimo é preservada', () => {
  const tasks = [
    { id: 'task-sexta', date: '2026-10-16' }, // Sexta-feira prevista
    { id: 'task-fantasma-1', date: '2026-10-01' },
    { id: 'task-fantasma-2', date: '2026-10-02' }
  ];

  const executions = [
    { id: 'exec-real-segunda', date: '2026-10-18' } // Feita no domingo/segunda (2 dias de atraso dentro da tolerância de 4 dias)
  ];

  const { matchedTaskIds, orphanTaskIds } = matchExecutionsToTasks(tasks, executions, 7);

  assert.ok(matchedTaskIds.has('task-sexta'), 'A tarefa legítima com atraso tolerável deve ser preservada como EXECUTADA');
  assert.ok(orphanTaskIds.has('task-fantasma-1'), 'A tarefa fantasma do dia 01 deve ser detectada como órfã');
  assert.ok(orphanTaskIds.has('task-fantasma-2'), 'A tarefa fantasma do dia 02 deve ser detectada como órfã');
  assert.equal(matchedTaskIds.size, 1, 'Apenas 1 tarefa deve ser casada com a única execução real existente');
});
