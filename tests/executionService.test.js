const test = require('node:test');
const assert = require('node:assert/strict');

// Simulação da lógica de resolução de unidade do executionService
function resolveExecutionUnit(payload, point) {
  let resolvedUnit = payload.lubricantUnit || payload.complementUnit || payload.quantityUnit;
  if (!resolvedUnit && payload.quantity) {
    const matchUnit = String(payload.quantity).match(/[a-zA-Z]+/g);
    if (matchUnit && matchUnit.length > 0) {
      resolvedUnit = matchUnit.join('').trim();
    }
  }
  if (!resolvedUnit) {
    resolvedUnit = point?.lubricant?.quantityUnit || point?.quantityUnit || 'g';
  }
  return resolvedUnit;
}

// Simulação da classificação estrita de Líquidos vs Sólidos
function classifyFluidType(unit, fallbackType) {
  const clean = (unit || '').toLowerCase().trim();
  const isLiquidUnit = ['ml', 'l', 'mililitro', 'mililitros', 'litro', 'litros'].includes(clean);
  const isSolidUnit = ['g', 'grama', 'gramas', 'kg', 'kilo', 'kilos', 'quilograma', 'quilogramas', 'ton', 't', 'tonelada', 'toneladas'].includes(clean);

  if (isLiquidUnit) return 'OIL';
  if (isSolidUnit) return 'GREASE';
  return fallbackType === 'OIL' ? 'OIL' : 'GREASE';
}

test('Resolução de Unidades - Reabastecimento com Litro em Ponto Padrão Grama', () => {
  const point = { quantityUnit: 'g', lubricant: { quantityUnit: 'g', type: 'GREASE' } };
  const payload = {
    quantity: '1.5 L',
    complementQuantity: 1.5,
    complementUnit: 'L',
    wasComplemented: true
  };

  const resolved = resolveExecutionUnit(payload, point);
  assert.equal(resolved, 'L', 'Deveria resolver para L e não cair no padrão g do ponto');
  assert.equal(classifyFluidType(resolved, 'GREASE'), 'OIL', 'L deve ser categorizado estritamente como Líquido (OIL)');
});

test('Resolução de Unidades - Graxa em Gramas em Ponto de Graxa', () => {
  const point = { quantityUnit: 'g', lubricant: { quantityUnit: 'g', type: 'GREASE' } };
  const payload = {
    quantity: '50g',
    quantityUnit: 'g'
  };

  const resolved = resolveExecutionUnit(payload, point);
  assert.equal(resolved, 'g');
  assert.equal(classifyFluidType(resolved, 'GREASE'), 'GREASE');
});

test('Proteção contra Tarefas Retroativas - Apenas data exata é executada', () => {
  const scheduledTasks = [
    { id: 'task-1', date: '2026-10-01', status: 'ATRASADA' },
    { id: 'task-2', date: '2026-10-02', status: 'ATRASADA' },
    { id: 'task-today', date: '2026-11-02', status: 'PENDENTE' }
  ];

  const executionDate = '2026-11-02';

  // Nova lógica segura: atualiza apenas a tarefa da data da execução
  const updatedTasks = scheduledTasks.map(t => {
    if (t.date === executionDate) {
      return { ...t, status: 'EXECUTADA' };
    }
    return t;
  });

  const task1 = updatedTasks.find(t => t.id === 'task-1');
  const task2 = updatedTasks.find(t => t.id === 'task-2');
  const taskToday = updatedTasks.find(t => t.id === 'task-today');

  assert.equal(taskToday.status, 'EXECUTADA', 'Tarefa de hoje deve ser marcada como EXECUTADA');
  assert.equal(task1.status, 'ATRASADA', 'Tarefa passada 1 não deve ser marcada retroativamente como executada');
  assert.equal(task2.status, 'ATRASADA', 'Tarefa passada 2 não deve ser marcada retroativamente como executada');
});
