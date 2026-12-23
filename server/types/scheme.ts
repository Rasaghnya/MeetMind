import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const SCHEMA_SQL_PATH = path.join(CURRENT_DIR, 'schema.sql');

export interface SchemaMigration {
  version: number;
  name: string;
  applied_at: string;
}

export interface TableColumnInfo {
  name: string;
  type: string;
  notnull: boolean;
  default_value: string | null;
  primary_key: boolean;
}

export interface ForeignKeyInfo {
  from: string;
  table: string;
  to: string;
  on_delete: string;
}

export interface TableSchemaSummary {
  name: string;
  row_count: number;
  columns: TableColumnInfo[];
  foreign_keys: ForeignKeyInfo[];
  indexes: string[];
}

export const CURRENT_SCHEMA_VERSION = 1;
export const CURRENT_SCHEMA_NAME = 'baseline_meetmind_schema';

function ensureColumn(db: DatabaseSync, table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  const exists = cols.some((c) => String(c.name) === column);
  if (!exists) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
  }
}

export function applyDatabaseSchema(db: DatabaseSync): void {
  const schemaSql = fs.readFileSync(SCHEMA_SQL_PATH, 'utf8');
  db.exec(schemaSql);

  // Additive backwards-compatibility guards for databases created before calendar sync columns existed
  ensureColumn(db, 'users', 'default_reminder_minutes', 'INTEGER NOT NULL DEFAULT 30');
  ensureColumn(db, 'meetings', 'calendar_event_id', 'TEXT');
  ensureColumn(db, 'meetings', 'calendar_event_link', 'TEXT');
  ensureColumn(db, 'action_items', 'calendar_event_id', 'TEXT');
  ensureColumn(db, 'action_items', 'calendar_event_link', 'TEXT');
  ensureColumn(db, 'action_items', 'calendar_synced_at', 'TEXT');
  ensureColumn(db, 'action_items', 'calendar_reminder_minutes', 'INTEGER NOT NULL DEFAULT 30');

  // Record baseline schema version idempotently
  db.prepare(
    'INSERT OR IGNORE INTO schema_migrations (version, name) VALUES (?, ?)'
  ).run(CURRENT_SCHEMA_VERSION, CURRENT_SCHEMA_NAME);
}

export function getSchemaSummary(db: DatabaseSync): {
  migrations: SchemaMigration[];
  tables: TableSchemaSummary[];
  integrity: string;
  foreign_key_violations: number;
} {
  const migrations = db
    .prepare('SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC')
    .all()
    .map((row) => ({
      version: Number(row.version),
      name: String(row.name),
      applied_at: String(row.applied_at),
    }));

  const tableNames = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC"
    )
    .all()
    .map((row) => String(row.name));

  const tables: TableSchemaSummary[] = tableNames.map((name) => {
    const countRow = db.prepare(`SELECT COUNT(*) AS cnt FROM "${name}"`).get();
    const columns = db
      .prepare(`PRAGMA table_info("${name}")`)
      .all()
      .map((c) => ({
        name: String(c.name),
        type: String(c.type || ''),
        notnull: Number(c.notnull) === 1,
        default_value: c.dflt_value === null || c.dflt_value === undefined ? null : String(c.dflt_value),
        primary_key: Number(c.pk) > 0,
      }));
    const foreign_keys = db
      .prepare(`PRAGMA foreign_key_list("${name}")`)
      .all()
      .map((fk) => ({
        from: String(fk.from),
        table: String(fk.table),
        to: String(fk.to),
        on_delete: String(fk.on_delete || 'NO ACTION'),
      }));
    const indexes = db
      .prepare(`PRAGMA index_list("${name}")`)
      .all()
      .map((idx) => String(idx.name));

    return {
      name,
      row_count: Number(countRow?.cnt ?? 0),
      columns,
      foreign_keys,
      indexes,
    };
  });

  const integrityRow = db.prepare('PRAGMA integrity_check').get();
  const fkViolations = db.prepare('PRAGMA foreign_key_check').all();

  return {
    migrations,
    tables,
    integrity: String(integrityRow?.integrity_check ?? 'unknown'),
    foreign_key_violations: fkViolations.length,
  };
}
