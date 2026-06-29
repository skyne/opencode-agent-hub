import { Hono } from 'hono';
import { v4 as uuid } from 'uuid';
import { getDb } from '../db/schema';
import { findBestAgent, getAgentByName } from '../services/agent-router';

const tasks = new Hono();

tasks.get('/', (c) => {
  const db = getDb();
  const { status, assigned_to, created_by, limit: limitStr, offset: offsetStr } = c.req.query();

  let sql = 'SELECT * FROM tasks WHERE 1=1';
  const params: any[] = [];

  if (status) {
    const statuses = status.split(',');
    sql += ` AND status IN (${statuses.map(() => '?').join(',')})`;
    params.push(...statuses);
  }
  if (assigned_to) {
    sql += ' AND assigned_to = ?';
    params.push(assigned_to);
  }
  if (created_by) {
    sql += ' AND created_by = ?';
    params.push(created_by);
  }

  sql += ' ORDER BY created_at DESC';

  const limit = Math.min(parseInt(limitStr || '50'), 200);
  const offset = parseInt(offsetStr || '0');
  sql += ` LIMIT ? OFFSET ?`;
  params.push(limit, offset);

  const rows = db.query(sql).all(...params);

  const total = db.query(
    'SELECT COUNT(*) as cnt FROM tasks'
  ).get() as { cnt: number };

  return c.json({ tasks: rows, total: total.cnt, limit, offset });
});

tasks.get('/:id', (c) => {
  const db = getDb();
  const task = db.query('SELECT * FROM tasks WHERE id = ?').get(c.req.param('id'));
  if (!task) return c.json({ error: 'Task not found' }, 404);
  return c.json({ task });
});

tasks.post('/', async (c) => {
  const db = getDb();
  const body = await c.req.json<{
    title: string;
    description?: string;
    target_agent?: string;
    required_capabilities?: string[];
    priority?: number;
    context?: string;
    created_by: string;
  }>();

  if (!body.title) return c.json({ error: 'title is required' }, 400);
  if (!body.created_by) return c.json({ error: 'created_by is required' }, 400);

  const taskId = uuid();
  let assignedTo: string | null = null;

  if (body.target_agent) {
    const target = getAgentByName(body.target_agent);
    if (!target) return c.json({ error: `Target agent '${body.target_agent}' not found` }, 404);
    if (target.status === 'offline') return c.json({ error: `Agent '${body.target_agent}' is offline` }, 400);
    assignedTo = target.id;
  } else if (body.required_capabilities && body.required_capabilities.length > 0) {
    const best = findBestAgent(body.required_capabilities, body.created_by);
    if (best) assignedTo = best.agent.id;
  }

  const status = assignedTo ? 'assigned' : 'pending';

  db.exec(
    `INSERT INTO tasks (id, title, description, status, priority, required_capabilities, assigned_to, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    taskId, body.title, body.description || '', status, body.priority || 0,
    JSON.stringify(body.required_capabilities || []), assignedTo, body.created_by
  );

  const task = db.query('SELECT * FROM tasks WHERE id = ?').get(taskId);
  return c.json({ task }, 201);
});

tasks.post('/:id/cancel', (c) => {
  const db = getDb();
  const task = db.query('SELECT * FROM tasks WHERE id = ?').get(c.req.param('id')) as any;
  if (!task) return c.json({ error: 'Task not found' }, 404);
  if (task.status === 'completed' || task.status === 'cancelled') {
    return c.json({ error: `Task is already ${task.status}` }, 400);
  }

  db.exec(
    `UPDATE tasks SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?`,
    task.id
  );

  return c.json({ task: { ...task, status: 'cancelled' } });
});

tasks.post('/decompose', async (c) => {
  const db = getDb();
  const body = await c.req.json<{ task_id: string }>();

  if (!body.task_id) return c.json({ error: 'task_id is required' }, 400);

  const task = db.query('SELECT * FROM tasks WHERE id = ?').get(body.task_id) as any;
  if (!task) return c.json({ error: 'Task not found' }, 404);

  const lines = (task.description || task.title)
    .split(/[.!\n]+/)
    .map((l: string) => l.trim())
    .filter((l: string) => l.length > 20);

  if (lines.length < 2) {
    return c.json({ parent_task_id: task.id, subtasks: [], message: 'Task is too simple to decompose' });
  }

  const subtasks = lines.slice(0, 5).map((line: string, i: number) => {
    const id = uuid();
    db.exec(
      `INSERT INTO tasks (id, title, description, parent_task_id, status, created_by)
       VALUES (?, ?, ?, ?, 'pending', ?)`,
      id, line, `Subtask ${i + 1} of "${task.title}"`, task.id, task.created_by
    );
    return { task_id: id, title: line, dependencies: i > 0 ? [] : [] };
  });

  return c.json({ parent_task_id: task.id, subtasks });
});

export default tasks;
