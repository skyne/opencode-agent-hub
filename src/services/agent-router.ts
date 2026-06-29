import { v4 as uuid } from 'uuid';
import { getDb } from '../db/schema';

interface Capability {
  name: string;
  description?: string;
  confidence?: number;
}

export function registerAgent(
  name: string,
  capabilities: Capability[],
  metadata: Record<string, any>
): { agent_id: string; existing: boolean } {
  const db = getDb();
  const existing = db.query('SELECT id FROM agents WHERE name = ?').get(name);

  if (existing) {
    db.exec(
      `UPDATE agents SET status = 'online', last_seen = datetime('now'), metadata = ? WHERE id = ?`,
      JSON.stringify(metadata),
      existing.id
    );
    db.exec('DELETE FROM agent_capabilities WHERE agent_id = ?', existing.id);
    insertCapabilities(db, existing.id, capabilities);
    return { agent_id: existing.id, existing: true };
  }

  const id = uuid();
  db.exec(
    `INSERT INTO agents (id, name, status, last_seen, metadata) VALUES (?, ?, 'online', datetime('now'), ?)`,
    id,
    name,
    JSON.stringify(metadata)
  );
  insertCapabilities(db, id, capabilities);
  return { agent_id: id, existing: false };
}

function insertCapabilities(db: any, agentId: string, capabilities: Capability[]) {
  const insert = db.prepare(
    `INSERT INTO agent_capabilities (id, agent_id, capability, description, confidence) VALUES (?, ?, ?, ?, ?)`
  );
  for (const cap of capabilities) {
    insert.run(uuid(), agentId, cap.name, cap.description || '', cap.confidence ?? 1.0);
  }
}

export function updateAgentStatus(agentId: string, status: string) {
  const db = getDb();
  db.exec(
    `UPDATE agents SET status = ?, last_seen = datetime('now') WHERE id = ?`,
    status,
    agentId
  );
}

export function markAgentOffline(agentId: string) {
  const db = getDb();
  db.exec(
    `UPDATE agents SET status = 'offline', last_seen = datetime('now') WHERE id = ?`,
    agentId
  );
}

export function getAgentProfile(agentId: string) {
  const db = getDb();
  const agent = db.query('SELECT * FROM agents WHERE id = ?').get(agentId);
  if (!agent) return null;
  return enrichAgent(agent);
}

export function getAgentByName(name: string) {
  const db = getDb();
  const agent = db.query('SELECT * FROM agents WHERE name = ?').get(name);
  if (!agent) return null;
  return enrichAgent(agent);
}

export function listOnlineAgents() {
  const db = getDb();
  const agents = db.query(
    "SELECT * FROM agents WHERE status != 'offline' ORDER BY last_seen DESC"
  ).all();
  return agents.map(enrichAgent);
}

export function listAgentsByCapability(capability: string) {
  const db = getDb();
  const agents = db.query(
    `SELECT DISTINCT a.* FROM agents a
     JOIN agent_capabilities ac ON a.id = ac.agent_id
     WHERE ac.capability = ? AND a.status != 'offline'
     ORDER BY ac.confidence DESC`
  ).all(capability);
  return agents.map(enrichAgent);
}

export function findBestAgent(
  requiredCapabilities: string[],
  excludeAgentId?: string
): { agent: any; score: number } | null {
  const db = getDb();
  const online = db.query(
    "SELECT id FROM agents WHERE status = 'online'"
  ).all() as { id: string }[];

  let best: { agent: any; score: number } | null = null;

  for (const row of online) {
    if (row.id === excludeAgentId) continue;

    const caps = db.query(
      'SELECT capability, confidence FROM agent_capabilities WHERE agent_id = ?'
    ).all(row.id) as { capability: string; confidence: number }[];

    const capNames = new Set(caps.map(c => c.capability));
    let score = 0;
    for (const req of requiredCapabilities) {
      const match = caps.find(c => c.capability === req);
      if (match) {
        score += match.confidence;
      }
    }

    if (score > 0) {
      const activeCount = (db.query(
        "SELECT COUNT(*) as cnt FROM tasks WHERE assigned_to = ? AND status IN ('assigned', 'in_progress')"
      ).get(row.id) as { cnt: number }).cnt;

      const penalty = activeCount * 0.1;
      const finalScore = score - penalty;

      if (!best || finalScore > best.score) {
        const agentData = db.query('SELECT * FROM agents WHERE id = ?').get(row.id);
        best = { agent: enrichAgent(agentData), score: finalScore };
      }
    }
  }

  return best;
}

export function getActiveTaskCount(agentId: string): number {
  const db = getDb();
  const row = db.query(
    "SELECT COUNT(*) as cnt FROM tasks WHERE assigned_to = ? AND status IN ('assigned', 'in_progress')"
  ).get(agentId) as { cnt: number };
  return row.cnt;
}

function enrichAgent(agent: any) {
  const db = getDb();
  const caps = db.query(
    'SELECT capability, description, confidence FROM agent_capabilities WHERE agent_id = ?'
  ).all(agent.id);
  return {
    ...agent,
    capabilities: caps.map((c: any) => ({
      name: c.capability,
      description: c.description,
      confidence: c.confidence,
    })),
    active_tasks: getActiveTaskCount(agent.id),
  };
}
