import path from 'path';
import { mkdirSync } from 'fs';
import { createDatabase, setInstance, getInstance } from './database';

let db: any = null;

export function getDb(dbPath?: string): any {
  if (db) return db;
  const fp = dbPath || path.join(process.cwd(), 'data', 'hub.db');
  mkdirSync(path.dirname(fp), { recursive: true });
  db = createDatabase(fp);
  setInstance(db);
  initSchema(db);
  return db;
}

function initSchema(db: any) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS agents (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'online',
      last_seen TEXT NOT NULL DEFAULT (datetime('now')),
      metadata TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_capabilities (
      id TEXT PRIMARY KEY,
      agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
      capability TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      confidence REAL NOT NULL DEFAULT 1.0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  db.exec('CREATE INDEX IF NOT EXISTS idx_agent_caps_agent ON agent_capabilities(agent_id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_agent_caps_name ON agent_capabilities(capability)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_agents_status ON agents(status)');

  db.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      parent_task_id TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      priority INTEGER NOT NULL DEFAULT 0,
      required_capabilities TEXT NOT NULL DEFAULT '[]',
      assigned_to TEXT,
      created_by TEXT NOT NULL,
      result TEXT,
      error TEXT,
      progress REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      completed_at TEXT
    )
  `);

  db.exec('CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assigned_to)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_tasks_creator ON tasks(created_by)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_tasks_parent ON tasks(parent_task_id)');
}

export function closeDb() {
  if (db) {
    db.close();
    db = null;
  }
}
