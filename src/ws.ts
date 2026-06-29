import { v4 as uuid } from 'uuid';
import { getDb } from './db/schema';
import {
  registerAgent,
  updateAgentStatus,
  markAgentOffline,
  getAgentProfile,
  getAgentByName,
  listOnlineAgents,
  listAgentsByCapability,
  findBestAgent,
} from './services/agent-router';

let wsServer: any = null;
let wss: any = null;

const agentConnections = new Map<string, any>();
const agentIdByName = new Map<string, string>();

const HEARTBEAT_TIMEOUT = 70_000;
const heartbeatTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function setWsServer(server: any) {
  wsServer = server;
}

export function setWss(wsServerInstance: any) {
  wss = wsServerInstance;
}

function isBun(): boolean {
  return typeof process.versions.bun === 'string';
}

function send(ws: any, event: string, payload: any) {
  try {
    ws.send(JSON.stringify({ event, payload, ts: Date.now() }));
  } catch {}
}

function sendToAgent(agentId: string, event: string, payload: any) {
  const ws = agentConnections.get(agentId);
  if (ws) send(ws, event, payload);
}

function broadcast(event: string, payload: any) {
  const msg = JSON.stringify({ event, payload, ts: Date.now() });
  if (wsServer && typeof wsServer.publish === 'function') {
    wsServer.publish('agents', msg);
  }
  if (wss) {
    wss.clients.forEach((client: any) => {
      if (client.readyState === 1) {
        client.send(msg);
      }
    });
  }
}

function broadcastToOtherAgents(senderAgentId: string, event: string, payload: any) {
  const msg = JSON.stringify({ event, payload, ts: Date.now() });
  if (wsServer && typeof wsServer.publish === 'function') {
    wsServer.publish('agents', msg);
  }
  if (wss) {
    wss.clients.forEach((client: any) => {
      if (client.readyState === 1 && client.data?.agent_id !== senderAgentId) {
        client.send(msg);
      }
    });
  }
}

function resetHeartbeat(agentId: string) {
  const existing = heartbeatTimers.get(agentId);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    const ws = agentConnections.get(agentId);
    if (ws) {
      try { ws.close(); } catch {}
      agentConnections.delete(agentId);
    }
    markAgentOffline(agentId);
    broadcast('agent:offline', { agent_id: agentId });
    heartbeatTimers.delete(agentId);
  }, HEARTBEAT_TIMEOUT);
  heartbeatTimers.set(agentId, timer);
}

function clearHeartbeat(agentId: string) {
  const existing = heartbeatTimers.get(agentId);
  if (existing) {
    clearTimeout(existing);
    heartbeatTimers.delete(agentId);
  }
}

function emitOnlineAgents() {
  const agents = listOnlineAgents();
  broadcast('agent:presence', { agents });
}

function handleRegister(ws: any, payload: any) {
  const { name, capabilities = [], metadata = {} } = payload || {};
  if (!name) {
    return send(ws, 'error', { message: 'agent:register requires a name' });
  }

  const result = registerAgent(name, capabilities, metadata);
  ws.data = ws.data || {};
  ws.data.agent_id = result.agent_id;
  ws.data.agent_name = name;

  agentConnections.set(result.agent_id, ws);
  agentIdByName.set(name, result.agent_id);

  resetHeartbeat(result.agent_id);

  const profile = getAgentProfile(result.agent_id);
  send(ws, 'agent:registered', { agent_id: result.agent_id, name, existing: result.existing });

  broadcast('agent:online', {
    agent_id: result.agent_id,
    name,
    capabilities: profile?.capabilities || [],
    metadata,
  });
  emitOnlineAgents();
}

function handleHeartbeat(ws: any, payload: any) {
  const agentId = ws.data?.agent_id;
  if (!agentId) return send(ws, 'error', { message: 'Not registered' });

  const status = payload?.status || 'online';
  updateAgentStatus(agentId, status);
  resetHeartbeat(agentId);
  send(ws, 'agent:heartbeat_ack', { status });
}

function handleAgentList(ws: any, payload: any) {
  const filter = payload?.filter || {};
  let agents: any[];
  if (filter.capabilities && filter.capabilities.length > 0) {
    agents = listAgentsByCapability(filter.capabilities[0]);
  } else {
    agents = listOnlineAgents();
  }
  send(ws, 'agent:list_result', { agents: agents.map(a => ({
    id: a.id,
    name: a.name,
    status: a.status,
    capabilities: a.capabilities,
    metadata: a.metadata,
    active_tasks: a.active_tasks,
    last_seen: a.last_seen,
  })) });
}

function handleTaskCreate(ws: any, payload: any) {
  const creatorId = ws.data?.agent_id;
  if (!creatorId) return send(ws, 'error', { message: 'Not registered' });
  const creatorName = ws.data?.agent_name;

  const { title, description, target_agent, required_capabilities = [], priority = 0, context } = payload || {};
  if (!title) return send(ws, 'error', { message: 'task:create requires a title' });

  const db = getDb();
  const taskId = uuid();

  let assignedTo: string | null = null;

  if (target_agent) {
    const target = getAgentByName(target_agent) || getAgentProfile(target_agent);
    if (!target) return send(ws, 'error', { message: `Target agent '${target_agent}' not found` });
    if (target.status === 'offline') return send(ws, 'error', { message: `Agent '${target_agent}' is offline` });
    assignedTo = target.id;
  } else if (required_capabilities.length > 0) {
    const best = findBestAgent(required_capabilities, creatorId);
    if (best) {
      assignedTo = best.agent.id;
    }
  }

  const status = assignedTo ? 'assigned' : 'pending';

  db.exec(
    `INSERT INTO tasks (id, title, description, status, priority, required_capabilities, assigned_to, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    taskId, title, description || '', status, priority,
    JSON.stringify(required_capabilities), assignedTo, creatorId
  );

  send(ws, 'task:created', {
    task_id: taskId,
    title,
    status,
    assigned_to: assignedTo || null,
  });

  if (assignedTo) {
    const profile = getAgentProfile(creatorId);
    sendToAgent(assignedTo, 'task:assigned', {
      task_id: taskId,
      title,
      description: description || '',
      required_capabilities,
      priority,
      created_by: creatorId,
      created_by_name: creatorName,
      context: context || null,
    });
    send(ws, 'task:assigned_to', {
      task_id: taskId,
      assigned_to: assignedTo,
      assigned_to_name: getAgentProfile(assignedTo)?.name || 'unknown',
    });
  }
}

function handleTaskUpdate(ws: any, payload: any) {
  const agentId = ws.data?.agent_id;
  if (!agentId) return send(ws, 'error', { message: 'Not registered' });

  const { task_id, status, progress, message: updateMessage } = payload || {};
  if (!task_id) return send(ws, 'error', { message: 'task:update requires task_id' });

  const db = getDb();
  const task = db.query('SELECT * FROM tasks WHERE id = ?').get(task_id) as any;
  if (!task) return send(ws, 'error', { message: `Task ${task_id} not found` });
  if (task.assigned_to !== agentId) return send(ws, 'error', { message: 'Not assigned to this task' });

  const updates: string[] = [];
  const params: any[] = [];

  if (status) {
    updates.push('status = ?');
    params.push(status);
  }
  if (progress !== undefined) {
    updates.push('progress = ?');
    params.push(Math.max(0, Math.min(1, progress)));
  }
  updates.push("updated_at = datetime('now')");
  params.push(task_id);

  if (updates.length > 0) {
    db.exec(`UPDATE tasks SET ${updates.join(', ')} WHERE id = ?`, ...params);
  }

  sendToAgent(task.created_by, 'task:status', {
    task_id,
    status: status || task.status,
    progress: progress !== undefined ? progress : task.progress,
    message: updateMessage || null,
    agent_id: agentId,
    agent_name: ws.data?.agent_name,
  });
}

function handleTaskComplete(ws: any, payload: any) {
  const agentId = ws.data?.agent_id;
  if (!agentId) return send(ws, 'error', { message: 'Not registered' });

  const { task_id, result = {} } = payload || {};
  if (!task_id) return send(ws, 'error', { message: 'task:complete requires task_id' });

  const db = getDb();
  const task = db.query('SELECT * FROM tasks WHERE id = ?').get(task_id) as any;
  if (!task) return send(ws, 'error', { message: `Task ${task_id} not found` });
  if (task.assigned_to !== agentId) return send(ws, 'error', { message: 'Not assigned to this task' });

  db.exec(
    `UPDATE tasks SET status = 'completed', result = ?, progress = 1.0, updated_at = datetime('now'), completed_at = datetime('now') WHERE id = ?`,
    JSON.stringify(result), task_id
  );

  send(ws, 'task:completed_ack', { task_id });

  sendToAgent(task.created_by, 'task:completed', {
    task_id,
    result,
    agent_id: agentId,
    agent_name: ws.data?.agent_name,
  });
}

function handleTaskFailed(ws: any, payload: any) {
  const agentId = ws.data?.agent_id;
  if (!agentId) return send(ws, 'error', { message: 'Not registered' });

  const { task_id, error } = payload || {};
  if (!task_id) return send(ws, 'error', { message: 'task:failed requires task_id' });

  const db = getDb();
  const task = db.query('SELECT * FROM tasks WHERE id = ?').get(task_id) as any;
  if (!task) return send(ws, 'error', { message: `Task ${task_id} not found` });
  if (task.assigned_to !== agentId) return send(ws, 'error', { message: 'Not assigned to this task' });

  db.exec(
    `UPDATE tasks SET status = 'failed', error = ?, updated_at = datetime('now') WHERE id = ?`,
    error || 'Unknown error', task_id
  );

  send(ws, 'task:failed_ack', { task_id });

  sendToAgent(task.created_by, 'task:failed', {
    task_id,
    error: error || 'Unknown error',
    agent_id: agentId,
    agent_name: ws.data?.agent_name,
  });
}

function handleTaskDecompose(ws: any, payload: any) {
  const agentId = ws.data?.agent_id;
  if (!agentId) return send(ws, 'error', { message: 'Not registered' });

  const { task_id } = payload || {};
  if (!task_id) return send(ws, 'error', { message: 'task:decompose requires task_id' });

  const db = getDb();
  const task = db.query('SELECT * FROM tasks WHERE id = ?').get(task_id) as any;
  if (!task) return send(ws, 'error', { message: `Task ${task_id} not found` });
  if (task.created_by !== agentId) return send(ws, 'error', { message: 'Not the creator of this task' });

  send(ws, 'task:decompose_ack', { task_id, status: 'decomposing' });

  decomposeWithAI(task, agentId, ws);
}

async function decomposeWithAI(task: any, creatorId: string, ws: any) {
  try {
    const providerType = process.env.AI_PROVIDER || '';
    if (!providerType) {
      return fallbackDecompose(task, creatorId, ws);
    }

    const { decomposeWithProvider } = await import('./services/decomposer');
    const subtasks = await decomposeWithProvider(task);
    finalizeDecomposition(task, subtasks, creatorId, ws);
  } catch {
    fallbackDecompose(task, creatorId, ws);
  }
}

function fallbackDecompose(task: any, creatorId: string, ws: any) {
  const lines = (task.description || task.title).split(/[.!\n]+/).filter((l: string) => l.trim().length > 20);
  if (lines.length < 2) {
    return send(ws, 'task:decomposed', {
      parent_task_id: task.id,
      subtasks: [],
      message: 'Task is too simple to decompose further',
    });
  }

  const db = getDb();
  const subtasks = lines.slice(0, 5).map((line: string, i: number) => {
    const id = uuid();
    db.exec(
      `INSERT INTO tasks (id, title, description, parent_task_id, status, created_by)
       VALUES (?, ?, ?, ?, 'pending', ?)`,
      id, line.trim(), `Subtask ${i + 1} of "${task.title}"`, task.id, creatorId
    );
    return { task_id: id, title: line.trim(), dependencies: i > 0 ? [subtasks[i - 1].task_id] : [] };
  });

  send(ws, 'task:decomposed', {
    parent_task_id: task.id,
    subtasks,
    message: `Decomposed into ${subtasks.length} subtasks`,
  });
}

function finalizeDecomposition(parentTask: any, subtaskDefs: any[], creatorId: string, ws: any) {
  const db = getDb();
  const subtasks = subtaskDefs.map((def: any) => {
    const id = uuid();
    db.exec(
      `INSERT INTO tasks (id, title, description, parent_task_id, status, required_capabilities, created_by)
       VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
      id, def.title, def.description || '', parentTask.id,
      JSON.stringify(def.required_capabilities || []), creatorId
    );
    return { task_id: id, title: def.title, dependencies: def.dependencies || [] };
  });

  send(ws, 'task:decomposed', {
    parent_task_id: parentTask.id,
    subtasks,
  });
}

function handleMessageSend(ws: any, payload: any) {
  const senderId = ws.data?.agent_id;
  if (!senderId) return send(ws, 'error', { message: 'Not registered' });
  const senderName = ws.data?.agent_name;

  const { to, type = 'message', content, reply_to } = payload || {};
  if (!to) return send(ws, 'error', { message: 'message:send requires a recipient (to)' });
  if (!content) return send(ws, 'error', { message: 'message:send requires content' });

  const targetId = agentIdByName.get(to) || to;
  const targetWs = agentConnections.get(targetId);

  if (!targetWs) {
    return send(ws, 'error', { message: `Agent '${to}' is not connected` });
  }

  const messageId = uuid();
  send(targetWs, 'message:recv', {
    message_id: messageId,
    from: senderId,
    from_name: senderName,
    type,
    content,
    reply_to: reply_to || null,
  });

  send(ws, 'message:sent', { message_id: messageId, to: targetId });
}

function handleCancelTask(ws: any, payload: any) {
  const agentId = ws.data?.agent_id;
  if (!agentId) return send(ws, 'error', { message: 'Not registered' });

  const { task_id } = payload || {};
  if (!task_id) return send(ws, 'error', { message: 'task:cancel requires task_id' });

  const db = getDb();
  const task = db.query('SELECT * FROM tasks WHERE id = ?').get(task_id) as any;
  if (!task) return send(ws, 'error', { message: `Task ${task_id} not found` });
  if (task.created_by !== agentId) return send(ws, 'error', { message: 'Not the creator of this task' });

  db.exec(
    `UPDATE tasks SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?`,
    task_id
  );

  send(ws, 'task:cancelled', { task_id });

  if (task.assigned_to && task.assigned_to !== agentId) {
    sendToAgent(task.assigned_to, 'task:cancelled', {
      task_id,
      message: 'The task was cancelled by its creator',
    });
  }
}

export const wsHandler = {
  open(ws: any) {
    ws.data = { agent_id: null, agent_name: null };
    if (isBun()) {
      ws.subscribe('agents');
    }
  },

  message(ws: any, raw: any) {
    try {
      const msg = JSON.parse(raw.toString());
      const event = msg.event;
      const payload = msg.payload || {};

      switch (event) {
        case 'agent:register': handleRegister(ws, payload); break;
        case 'agent:heartbeat': handleHeartbeat(ws, payload); break;
        case 'agent:list': handleAgentList(ws, payload); break;
        case 'task:create': handleTaskCreate(ws, payload); break;
        case 'task:update': handleTaskUpdate(ws, payload); break;
        case 'task:complete': handleTaskComplete(ws, payload); break;
        case 'task:failed': handleTaskFailed(ws, payload); break;
        case 'task:decompose': handleTaskDecompose(ws, payload); break;
        case 'task:cancel': handleCancelTask(ws, payload); break;
        case 'message:send': handleMessageSend(ws, payload); break;
        default:
          send(ws, 'error', { message: `Unknown event: ${event}` });
      }
    } catch {}
  },

  close(ws: any) {
    const agentId = ws.data?.agent_id;
    if (agentId) {
      agentConnections.delete(agentId);
      if (ws.data?.agent_name) {
        agentIdByName.delete(ws.data.agent_name);
      }
      clearHeartbeat(agentId);
      markAgentOffline(agentId);
      broadcast('agent:offline', { agent_id: agentId });
      emitOnlineAgents();
    }
  },
};
