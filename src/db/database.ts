let instance: any = null;

export function setInstance(db: any) {
  instance = db;
}

export function getInstance(): any {
  return instance;
}

export function createDatabase(path: string): any {
  const isBun = typeof process.versions.bun === 'string';
  if (isBun) {
    const { Database } = require('bun:sqlite');
    const db = new Database(path);
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA foreign_keys = ON');
    return db;
  }
  throw new Error('Node.js runtime not yet supported for agent-hub');
}
