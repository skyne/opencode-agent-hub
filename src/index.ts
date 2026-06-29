import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { getDb } from './db/schema';
import { authMiddleware } from './middleware/auth';
import { wsHandler, setWss } from './ws';
import agentsRoute from './routes/agents';
import tasksRoute from './routes/tasks';

const app = new Hono();

app.use('*', cors());

app.get('/health', (c) => {
  return c.json({ status: 'ok', service: 'opencode-agent-hub', version: '0.1.0' });
});

app.use('/agents/*', authMiddleware());
app.use('/tasks/*', authMiddleware());

app.route('/agents', agentsRoute);
app.route('/tasks', tasksRoute);

app.get('/', (c) => {
  return c.html(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>OpenCode Agent Hub</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 800px; margin: 40px auto; padding: 0 20px; background: #0d1117; color: #c9d1d9; }
    h1 { color: #58a6ff; }
    pre { background: #161b22; padding: 12px; border-radius: 6px; overflow-x: auto; }
    .status { color: #3fb950; }
    a { color: #58a6ff; }
  </style>
</head>
<body>
  <h1>OpenCode Agent Hub</h1>
  <p class="status">Running</p>
  <h2>Endpoints</h2>
  <pre>
GET  /health          Health check
GET  /agents          List online agents (?capability=typescript)
GET  /agents/:id      Agent profile
GET  /tasks           List tasks (?status=&assigned_to=&created_by=)
GET  /tasks/:id       Task details
POST /tasks           Create task (REST)
POST /tasks/:id/cancel Cancel task
POST /tasks/decompose Decompose task into subtasks
  </pre>
  <h2>WebSocket Events</h2>
  <pre>
agent:register      agent:registered     agent:online
agent:heartbeat     agent:heartbeat_ack  agent:offline
agent:list          agent:list_result    agent:presence
task:create         task:created         task:assigned
task:update         task:status          task:assigned_to
task:complete       task:completed       task:completed_ack
task:failed         task:failed          task:failed_ack
task:decompose      task:decomposed      task:decompose_ack
task:cancel         task:cancelled
message:send        message:sent         message:recv
  </pre>
</body>
</html>`);
});

getDb();

const isBun = typeof process.versions.bun === 'string';

if (isBun) {
  const { serveBun } = await import('./serve-bun');
  serveBun(app);
} else {
  const { serve } = await import('@hono/node-server');
  const { WebSocketServer } = await import('ws');

  const port = parseInt(process.env.PORT || '3738');
  const server = serve({ fetch: app.fetch, port });

  const wss = new WebSocketServer({ server, path: '/ws' });
  setWss(wss);

  wss.on('connection', (ws: any) => {
    wsHandler.open(ws);
    ws.on('message', (raw: any) => wsHandler.message(ws, raw));
    ws.on('close', () => wsHandler.close(ws));
  });

  console.log(`Hub server running at http://0.0.0.0:${port}`);
}

export default app;
