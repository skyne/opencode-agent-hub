import { Hono } from 'hono';
import { getDb } from '../db/schema';
import { getAgentProfile, listOnlineAgents, listAgentsByCapability } from '../services/agent-router';

const agents = new Hono();

agents.get('/', (c) => {
  const capability = c.req.query('capability');
  const result = capability ? listAgentsByCapability(capability) : listOnlineAgents();
  return c.json({ agents: result });
});

agents.get('/:id', (c) => {
  const profile = getAgentProfile(c.req.param('id'));
  if (!profile) return c.json({ error: 'Agent not found' }, 404);
  return c.json({ agent: profile });
});

export default agents;
