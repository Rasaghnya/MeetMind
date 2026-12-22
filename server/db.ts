import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'meetmind.sqlite');
export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    default_thinking_level TEXT NOT NULL DEFAULT 'medium',
    include_ai_suggestions INTEGER NOT NULL DEFAULT 1,
    default_reminder_minutes INTEGER NOT NULL DEFAULT 30,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS meetings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    meeting_date TEXT NOT NULL,
    participants_json TEXT NOT NULL DEFAULT '[]',
    source_type TEXT NOT NULL DEFAULT 'paste',
    original_filename TEXT,
    status TEXT NOT NULL DEFAULT 'draft',
    last_error TEXT,
    calendar_event_id TEXT,
    calendar_event_link TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS transcripts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    meeting_id INTEGER NOT NULL UNIQUE,
    raw_text TEXT NOT NULL,
    parsed_lines_json TEXT NOT NULL DEFAULT '[]',
    line_count INTEGER NOT NULL DEFAULT 0,
    has_speakers INTEGER NOT NULL DEFAULT 0,
    has_timestamps INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS analysis_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    meeting_id INTEGER NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    summary TEXT NOT NULL DEFAULT '',
    topics_json TEXT NOT NULL DEFAULT '[]',
    risks_json TEXT NOT NULL DEFAULT '[]',
    follow_up_questions_json TEXT NOT NULL DEFAULT '[]',
    model_name TEXT NOT NULL,
    is_current INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS decisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    meeting_id INTEGER NOT NULL,
    report_id INTEGER,
    description TEXT NOT NULL,
    classification TEXT NOT NULL DEFAULT 'explicit',
    confidence REAL NOT NULL DEFAULT 0.75,
    speaker TEXT,
    timestamp_label TEXT,
    evidence_quote TEXT,
    evidence_line INTEGER,
    review_status TEXT NOT NULL DEFAULT 'pending',
    user_modified INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE,
    FOREIGN KEY (report_id) REFERENCES analysis_reports(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS action_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_code TEXT NOT NULL,
    meeting_id INTEGER NOT NULL,
    report_id INTEGER,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    owner TEXT,
    deadline TEXT,
    priority TEXT NOT NULL DEFAULT 'normal',
    status TEXT NOT NULL DEFAULT 'pending',
    classification TEXT NOT NULL DEFAULT 'explicit',
    confidence REAL NOT NULL DEFAULT 0.75,
    speaker TEXT,
    timestamp_label TEXT,
    evidence_quote TEXT,
    evidence_line INTEGER,
    review_status TEXT NOT NULL DEFAULT 'pending',
    user_modified INTEGER NOT NULL DEFAULT 0,
    calendar_event_id TEXT,
    calendar_event_link TEXT,
    calendar_synced_at TEXT,
    calendar_reminder_minutes INTEGER NOT NULL DEFAULT 30,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE,
    FOREIGN KEY (report_id) REFERENCES analysis_reports(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS unresolved_points (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    meeting_id INTEGER NOT NULL,
    report_id INTEGER,
    description TEXT NOT NULL,
    context TEXT NOT NULL DEFAULT '',
    classification TEXT NOT NULL DEFAULT 'unresolved',
    confidence REAL NOT NULL DEFAULT 0.75,
    speaker TEXT,
    timestamp_label TEXT,
    evidence_quote TEXT,
    evidence_line INTEGER,
    is_resolved INTEGER NOT NULL DEFAULT 0,
    resolution_note TEXT NOT NULL DEFAULT '',
    user_modified INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE,
    FOREIGN KEY (report_id) REFERENCES analysis_reports(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS evidence_references (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    meeting_id INTEGER NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id INTEGER NOT NULL,
    quote_text TEXT NOT NULL,
    speaker TEXT,
    timestamp_label TEXT,
    line_number INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS evaluation_datasets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    transcript_text TEXT NOT NULL,
    last_run_at TEXT,
    last_model_name TEXT,
    metrics_json TEXT,
    comparison_json TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS ground_truth_annotations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    dataset_id INTEGER NOT NULL,
    annotation_type TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL,
    owner TEXT,
    deadline TEXT,
    classification TEXT NOT NULL DEFAULT 'explicit',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (dataset_id) REFERENCES evaluation_datasets(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_meetings_user_id ON meetings(user_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions(token_hash);
  CREATE INDEX IF NOT EXISTS idx_decisions_meeting_id ON decisions(meeting_id);
  CREATE INDEX IF NOT EXISTS idx_action_items_meeting_id ON action_items(meeting_id);
  CREATE INDEX IF NOT EXISTS idx_unresolved_meeting_id ON unresolved_points(meeting_id);
  CREATE INDEX IF NOT EXISTS idx_evidence_meeting_id ON evidence_references(meeting_id);
  CREATE INDEX IF NOT EXISTS idx_eval_datasets_user_id ON evaluation_datasets(user_id);
  CREATE INDEX IF NOT EXISTS idx_gt_annotations_dataset_id ON ground_truth_annotations(dataset_id);
`);

function ensureColumn(table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  const exists = cols.some((c) => String(c.name) === column);
  if (!exists) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
  }
}

ensureColumn('users', 'default_reminder_minutes', 'INTEGER NOT NULL DEFAULT 30');
ensureColumn('meetings', 'calendar_event_id', 'TEXT');
ensureColumn('meetings', 'calendar_event_link', 'TEXT');
ensureColumn('action_items', 'calendar_event_id', 'TEXT');
ensureColumn('action_items', 'calendar_event_link', 'TEXT');
ensureColumn('action_items', 'calendar_synced_at', 'TEXT');
ensureColumn('action_items', 'calendar_reminder_minutes', 'INTEGER NOT NULL DEFAULT 30');

export function safeJsonParse<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string' || !value.trim()) {
    return fallback;
  }
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export function runInTransaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}
