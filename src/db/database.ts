import { createRequire } from 'module';

const _require = createRequire(import.meta.url);

let instance: any = null;

export function setInstance(db: any) {
  instance = db;
}

export function getInstance(): any {
  return instance;
}

function createBunDatabase(path: string) {
  const { Database } = _require('bun:sqlite');
  const db = new Database(path);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  return db;
}

function createNodeDatabase(path: string) {
  const Database = _require('better-sqlite3');
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.query = db.prepare;

  const origExec = db.exec.bind(db);

  db.exec = function (this: any, sql: string, ...params: any[]) {
    if (params.length > 0) {
      this.prepare(sql).run(...params);
    } else {
      origExec(sql);
    }
  };

  return db;
}

export function createDatabase(path: string): any {
  const isBun = typeof process.versions.bun === 'string';
  if (isBun) {
    return createBunDatabase(path);
  }
  return createNodeDatabase(path);
}
