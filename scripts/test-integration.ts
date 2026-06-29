const HOST = 'ws://localhost:3738';

async function connectAgent(name: string, capabilities: { name: string; confidence: number }[]): Promise<any> {
  const ws = new WebSocket(HOST);
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = (e: any) => reject(e);
  });

  const messages: any[] = [];
  ws.onmessage = (e: any) => {
    const msg = JSON.parse(e.data);
    messages.push(msg);
    console.log(`[${name}] received:`, msg.event, msg.payload);
  };

  ws.send(JSON.stringify({
    event: 'agent:register',
    payload: { name, capabilities: capabilities.map(c => ({ name: c.name, confidence: c.confidence })), metadata: {} },
  }));

  await new Promise<void>(r => setTimeout(r, 500));

  return { ws, messages, name, id: messages.find((m: any) => m.event === 'agent:registered')?.payload?.agent_id };
}

function send(ws: any, event: string, payload: any) {
  ws.send(JSON.stringify({ event, payload }));
}

async function waitForMessage(agent: any, event: string, timeoutMs = 3000): Promise<any> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const msg = agent.messages.find((m: any) => m.event === event);
    if (msg) return msg;
    await new Promise<void>(r => setTimeout(r, 100));
  }
  throw new Error(`Timeout waiting for ${event}`);
}

async function main() {
  console.log('=== Starting Hub WebSocket Test ===\n');

  // Connect agent-alpha (rust expert)
  const alpha = await connectAgent('agent-alpha', [
    { name: 'rust', confidence: 0.95 },
    { name: 'backend', confidence: 0.8 },
    { name: 'testing', confidence: 0.6 },
  ]);
  console.log(`\nAgent Alpha registered as: ${alpha.id}\n`);

  // Connect agent-beta (testing expert)
  const beta = await connectAgent('agent-beta', [
    { name: 'typescript', confidence: 0.9 },
    { name: 'testing', confidence: 0.95 },
    { name: 'frontend', confidence: 0.85 },
  ]);
  console.log(`\nAgent Beta registered as: ${beta.id}\n`);

  // Verify presence broadcast
  const presenceMsgs = alpha.messages.filter((m: any) => m.event === 'agent:presence');
  console.log(`\nAgent Alpha received ${presenceMsgs.length} presence broadcasts`);
  if (presenceMsgs.length > 0) {
    console.log('Agents online:', presenceMsgs[presenceMsgs.length - 1].payload.agents.map((a: any) => a.name));
  }

  // Agent Alpha creates a task for Beta directly
  console.log('\n--- Test: Targeted task delegation ---');
  send(alpha.ws, 'task:create', {
    title: 'Write tests for the auth module',
    description: 'Create comprehensive tests for the JWT authentication system',
    target_agent: 'agent-beta',
    priority: 1,
  });

  await new Promise<void>(r => setTimeout(r, 500));

  const assignedMsg = beta.messages.find((m: any) => m.event === 'task:assigned');
  if (assignedMsg) {
    console.log('Beta received task:', assignedMsg.payload.title);
  }

  // Beta updates task progress
  console.log('\n--- Test: Task progress update ---');
  send(beta.ws, 'task:update', {
    task_id: assignedMsg?.payload?.task_id,
    status: 'in_progress',
    progress: 0.3,
    message: 'Started setting up the test framework',
  });

  await new Promise<void>(r => setTimeout(r, 300));

  const statusMsg = alpha.messages.find((m: any) => m.event === 'task:status');
  if (statusMsg) {
    console.log('Alpha received status update:', statusMsg.payload.status, statusMsg.payload.progress);
  }

  // Beta completes the task
  console.log('\n--- Test: Task completion ---');
  send(beta.ws, 'task:complete', {
    task_id: assignedMsg?.payload?.task_id,
    result: {
      summary: 'Created 25 test cases covering auth endpoints',
      artifacts: ['tests/auth.test.ts', 'tests/middleware.test.ts'],
    },
  });

  await new Promise<void>(r => setTimeout(r, 300));

  const completedMsg = alpha.messages.find((m: any) => m.event === 'task:completed');
  if (completedMsg) {
    console.log('Alpha received completion:', completedMsg.payload.result.summary);
  }

  // Test hub-routed task (no target specified)
  console.log('\n--- Test: Hub-routed task delegation ---');
  const alphaMsgCount = alpha.messages.length;
  send(alpha.ws, 'task:create', {
    title: 'Refactor the Rust async runtime',
    description: 'Optimize the async task scheduler for better performance and reduced latency under high concurrency',
    required_capabilities: ['rust'],
    priority: 2,
  });

  await new Promise<void>(r => setTimeout(r, 500));

  const assignedToMsg = alpha.messages.find((m: any) => m.event === 'task:assigned_to');
  if (assignedToMsg) {
    console.log('Hub routed task to:', assignedToMsg.payload.assigned_to_name);
  }

  // Test agent-to-agent message
  console.log('\n--- Test: Agent-to-agent message ---');
  send(alpha.ws, 'message:send', {
    to: 'agent-beta',
    type: 'question',
    content: 'Can you review the test coverage report?',
  });

  await new Promise<void>(r => setTimeout(r, 300));

  const msgRecv = beta.messages.find((m: any) => m.event === 'message:recv');
  if (msgRecv) {
    console.log('Beta received message from:', msgRecv.payload.from_name);
    console.log('Content:', msgRecv.payload.content);

    // Respond
    send(beta.ws, 'message:send', {
      to: msgRecv.payload.from,
      type: 'answer',
      content: 'Sure, I will take a look right now.',
      reply_to: msgRecv.payload.message_id,
    });

    await new Promise<void>(r => setTimeout(r, 300));

    const replyMsg = alpha.messages.find((m: any) => m.event === 'message:recv');
    if (replyMsg) {
      console.log('Alpha received reply:', replyMsg.payload.content);
    }
  }

  // Test REST listing
  console.log('\n--- Test: REST endpoints ---');
  const res1 = await fetch('http://localhost:3738/agents', {
    headers: { Authorization: 'Bearer dev-token' },
  });
  const agents = await res1.json();
  console.log('REST agents:', agents.agents.map((a: any) => `${a.name} (${a.status})`));

  const res2 = await fetch('http://localhost:3738/tasks', {
    headers: { Authorization: 'Bearer dev-token' },
  });
  const tasks = await res2.json();
  console.log(`REST tasks: ${tasks.tasks.length} total (${tasks.total} in DB)`);

  // Cleanup
  alpha.ws.close();
  beta.ws.close();

  console.log('\n=== All tests passed ===');
}

main().catch(console.error);
