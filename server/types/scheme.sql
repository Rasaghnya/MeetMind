-- MeetMind SQLite Database Schema (Canonical Definition)
-- Schema Version: 1 (baseline_meetmind_schema)
-- Engine: SQLite 3 (WAL mode, foreign keys enforced)

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- Tracks applied schema versions for safe, repeatable initialization
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 1. User accounts & personal analysis/calendar preferences
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name TEXT NOT NULL CHECK (length(trim(full_name)) >= 2),
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  default_thinking_level TEXT NOT NULL DEFAULT 'medium'
    CHECK (default_thinking_level IN ('low', 'medium', 'high')),
  include_ai_suggestions INTEGER NOT NULL DEFAULT 1
    CHECK (include_ai_suggestions IN (0, 1)),
  default_reminder_minutes INTEGER NOT NULL DEFAULT 30
    CHECK (default_reminder_minutes BETWEEN 0 AND 40320),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 2. Hashed session tokens (HttpOnly cookie & Bearer auth)
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 3. Meeting metadata & processing lifecycle
CREATE TABLE IF NOT EXISTS meetings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  title TEXT NOT NULL CHECK (length(trim(title)) >= 1),
  meeting_date TEXT NOT NULL,
  participants_json TEXT NOT NULL DEFAULT '[]',
  source_type TEXT NOT NULL DEFAULT 'paste'
    CHECK (source_type IN ('paste', 'document', 'audio', 'calendar')),
  original_filename TEXT,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'processing', 'analyzed', 'error')),
  last_error TEXT,
  calendar_event_id TEXT,
  calendar_event_link TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 4. Raw & parsed meeting transcripts (1:1 with meetings)
CREATE TABLE IF NOT EXISTS transcripts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  meeting_id INTEGER NOT NULL UNIQUE,
  raw_text TEXT NOT NULL,
  parsed_lines_json TEXT NOT NULL DEFAULT '[]',
  line_count INTEGER NOT NULL DEFAULT 0 CHECK (line_count >= 0),
  has_speakers INTEGER NOT NULL DEFAULT 0 CHECK (has_speakers IN (0, 1)),
  has_timestamps INTEGER NOT NULL DEFAULT 0 CHECK (has_timestamps IN (0, 1)),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
);

-- 5. Versioned AI analysis reports per meeting
CREATE TABLE IF NOT EXISTS analysis_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  meeting_id INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  summary TEXT NOT NULL DEFAULT '',
  topics_json TEXT NOT NULL DEFAULT '[]',
  risks_json TEXT NOT NULL DEFAULT '[]',
  follow_up_questions_json TEXT NOT NULL DEFAULT '[]',
  model_name TEXT NOT NULL,
  is_current INTEGER NOT NULL DEFAULT 1 CHECK (is_current IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (meeting_id, version),
  FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
);

-- 6. Extracted & human-reviewed decisions
CREATE TABLE IF NOT EXISTS decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  meeting_id INTEGER NOT NULL,
  report_id INTEGER,
  description TEXT NOT NULL,
  classification TEXT NOT NULL DEFAULT 'explicit'
    CHECK (classification IN ('explicit', 'inferred', 'ai_suggestion', 'unresolved')),
  confidence REAL NOT NULL DEFAULT 0.75
    CHECK (confidence >= 0.0 AND confidence <= 1.0),
  speaker TEXT,
  timestamp_label TEXT,
  evidence_quote TEXT,
  evidence_line INTEGER CHECK (evidence_line IS NULL OR evidence_line >= 1),
  review_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (review_status IN ('pending', 'confirmed', 'rejected')),
  user_modified INTEGER NOT NULL DEFAULT 0 CHECK (user_modified IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE,
  FOREIGN KEY (report_id) REFERENCES analysis_reports(id) ON DELETE SET NULL
);

-- 7. Extracted action items, ownership, deadlines & Google Calendar sync state
CREATE TABLE IF NOT EXISTS action_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_code TEXT NOT NULL,
  meeting_id INTEGER NOT NULL,
  report_id INTEGER,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  owner TEXT,
  deadline TEXT,
  priority TEXT NOT NULL DEFAULT 'normal'
    CHECK (priority IN ('high', 'normal', 'low')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'in_progress', 'completed', 'rejected')),
  classification TEXT NOT NULL DEFAULT 'explicit'
    CHECK (classification IN ('explicit', 'inferred', 'ai_suggestion')),
  confidence REAL NOT NULL DEFAULT 0.75
    CHECK (confidence >= 0.0 AND confidence <= 1.0),
  speaker TEXT,
  timestamp_label TEXT,
  evidence_quote TEXT,
  evidence_line INTEGER CHECK (evidence_line IS NULL OR evidence_line >= 1),
  review_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (review_status IN ('pending', 'confirmed', 'rejected')),
  user_modified INTEGER NOT NULL DEFAULT 0 CHECK (user_modified IN (0, 1)),
  calendar_event_id TEXT,
  calendar_event_link TEXT,
  calendar_synced_at TEXT,
  calendar_reminder_minutes INTEGER NOT NULL DEFAULT 30
    CHECK (calendar_reminder_minutes BETWEEN 0 AND 40320),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (meeting_id, task_code),
  FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE,
  FOREIGN KEY (report_id) REFERENCES analysis_reports(id) ON DELETE SET NULL
);

-- 8. Unresolved discussion points & follow-up resolution notes
CREATE TABLE IF NOT EXISTS unresolved_points (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  meeting_id INTEGER NOT NULL,
  report_id INTEGER,
  description TEXT NOT NULL,
  context TEXT NOT NULL DEFAULT '',
  classification TEXT NOT NULL DEFAULT 'unresolved'
    CHECK (classification IN ('unresolved', 'inferred', 'ai_suggestion')),
  confidence REAL NOT NULL DEFAULT 0.75
    CHECK (confidence >= 0.0 AND confidence <= 1.0),
  speaker TEXT,
  timestamp_label TEXT,
  evidence_quote TEXT,
  evidence_line INTEGER CHECK (evidence_line IS NULL OR evidence_line >= 1),
  is_resolved INTEGER NOT NULL DEFAULT 0 CHECK (is_resolved IN (0, 1)),
  resolution_note TEXT NOT NULL DEFAULT '',
  user_modified INTEGER NOT NULL DEFAULT 0 CHECK (user_modified IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE,
  FOREIGN KEY (report_id) REFERENCES analysis_reports(id) ON DELETE SET NULL
);

-- 9. Exact transcript evidence citations linked to extracted entities
CREATE TABLE IF NOT EXISTS evidence_references (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  meeting_id INTEGER NOT NULL,
  entity_type TEXT NOT NULL
    CHECK (entity_type IN ('decision', 'action_item', 'unresolved')),
  entity_id INTEGER NOT NULL,
  quote_text TEXT NOT NULL,
  speaker TEXT,
  timestamp_label TEXT,
  line_number INTEGER CHECK (line_number IS NULL OR line_number >= 1),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
);

-- 10. Evaluation benchmark datasets & computed Precision/Recall/F1 metrics
CREATE TABLE IF NOT EXISTS evaluation_datasets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) >= 1),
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

-- 11. Manual ground-truth annotations for evaluation scoring
CREATE TABLE IF NOT EXISTS ground_truth_annotations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dataset_id INTEGER NOT NULL,
  annotation_type TEXT NOT NULL
    CHECK (annotation_type IN ('decision', 'action_item')),
  title TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL,
  owner TEXT,
  deadline TEXT,
  classification TEXT NOT NULL DEFAULT 'explicit'
    CHECK (classification IN ('explicit', 'inferred', 'ai_suggestion', 'unresolved')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (dataset_id) REFERENCES evaluation_datasets(id) ON DELETE CASCADE
);

-- Performance indexes
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_meetings_user_id ON meetings(user_id);
CREATE INDEX IF NOT EXISTS idx_meetings_user_date ON meetings(user_id, meeting_date DESC);
CREATE INDEX IF NOT EXISTS idx_analysis_reports_meeting_current ON analysis_reports(meeting_id, is_current);
CREATE INDEX IF NOT EXISTS idx_decisions_meeting_id ON decisions(meeting_id);
CREATE INDEX IF NOT EXISTS idx_decisions_classification ON decisions(classification, review_status);
CREATE INDEX IF NOT EXISTS idx_action_items_meeting_id ON action_items(meeting_id);
CREATE INDEX IF NOT EXISTS idx_action_items_status ON action_items(status, review_status);
CREATE INDEX IF NOT EXISTS idx_unresolved_meeting_id ON unresolved_points(meeting_id);
CREATE INDEX IF NOT EXISTS idx_evidence_meeting_id ON evidence_references(meeting_id);
CREATE INDEX IF NOT EXISTS idx_evidence_entity ON evidence_references(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_eval_datasets_user_id ON evaluation_datasets(user_id);
CREATE INDEX IF NOT EXISTS idx_gt_annotations_dataset_id ON ground_truth_annotations(dataset_id);
