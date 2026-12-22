import 'dotenv/config';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import { db, safeJsonParse, runInTransaction } from './server/db.ts';
import {
  type AuthenticatedRequest,
  hashPassword,
  verifyPassword,
  createSession,
  revokeSession,
  revokeAllUserSessions,
  cleanupExpiredSessions,
  serializeUser,
  requireAuth,
  setSessionCookie,
  clearSessionCookie,
} from './server/auth.ts';
import {
  parseTranscriptText,
  locateEvidenceInTranscript,
  extractTranscriptFromDocument,
} from './server/transcript.ts';
import {
  ANALYSIS_MODEL,
  TRANSCRIBE_MODEL,
  analyzeTranscriptWithGroq,
  transcribeAudioWithGroq,
  type StructuredMeetingAnalysis,
} from './server/groq.ts';
import {
  evaluatePredictions,
  textSimilarity,
  type GroundTruthItem,
} from './server/evaluation.ts';
import {
  verifyGoogleAccessToken,
  fetchUpcomingCalendarEvents,
  upsertActionItemCalendarEvent,
  deleteActionItemCalendarEvent,
} from './server/calendar.ts';
import { initWebSocketServer, emitUserEvent } from './server/ws.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

cleanupExpiredSessions();

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '5mb' }));

const uploadDoc = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const lower = file.originalname.toLowerCase();
    const ok =
      lower.endsWith('.txt') ||
      lower.endsWith('.md') ||
      lower.endsWith('.pdf') ||
      lower.endsWith('.docx') ||
      file.mimetype === 'text/plain' ||
      file.mimetype === 'application/pdf' ||
      file.mimetype === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    if (ok) cb(null, true);
    else cb(new Error('Unsupported document type. Upload a .txt, .pdf, or .docx file.'));
  },
});

const uploadAudio = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const lower = file.originalname.toLowerCase();
    const ok =
      file.mimetype.startsWith('audio/') ||
      /\.(mp3|wav|m4a|ogg|webm|flac|aac)$/i.test(lower);
    if (ok) cb(null, true);
    else cb(new Error('Unsupported audio format. Upload MP3, WAV, M4A, OGG, WebM, or FLAC audio.'));
  },
});

function inferAudioMimeType(originalName: string, providedMime: string): string {
  if (providedMime && providedMime.startsWith('audio/') && providedMime !== 'audio/x-m4a') {
    return providedMime;
  }
  const lower = originalName.toLowerCase();
  if (lower.endsWith('.mp3')) return 'audio/mp3';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.webm')) return 'audio/webm';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  if (lower.endsWith('.flac')) return 'audio/flac';
  if (lower.endsWith('.m4a') || lower.endsWith('.aac')) return 'audio/mp4';
  return 'audio/mpeg';
}

function parseIntId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function csvEscape(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function getGoogleCalendarToken(req: Request): string | null {
  const token = req.headers['x-google-calendar-token'];
  if (typeof token !== 'string' || !token.trim()) return null;
  return token.trim();
}

function persistMeetingAnalysis(options: {
  meetingId: number;
  userId: number;
  analysis: StructuredMeetingAnalysis;
  rawTranscript: string;
  preserveConfirmed: boolean;
  defaultReminderMinutes: number;
}): {
  reportId: number;
  decisionsSaved: number;
  actionsSaved: number;
  unresolvedSaved: number;
  preservedCount: number;
} {
  const parsed = parseTranscriptText(options.rawTranscript);

  return runInTransaction(() => {
    db.prepare(
      `UPDATE transcripts
       SET parsed_lines_json = ?, line_count = ?, has_speakers = ?, has_timestamps = ?, updated_at = datetime('now')
       WHERE meeting_id = ?`
    ).run(
      JSON.stringify(parsed.lines),
      parsed.line_count,
      parsed.has_speakers ? 1 : 0,
      parsed.has_timestamps ? 1 : 0,
      options.meetingId
    );

    const versionRow = db
      .prepare('SELECT COALESCE(MAX(version), 0) AS max_ver FROM analysis_reports WHERE meeting_id = ?')
      .get(options.meetingId);
    const nextVersion = Number(versionRow?.max_ver || 0) + 1;

    db.prepare('UPDATE analysis_reports SET is_current = 0 WHERE meeting_id = ?').run(options.meetingId);

    const reportResult = db
      .prepare(
        `INSERT INTO analysis_reports (meeting_id, version, summary, topics_json, risks_json, follow_up_questions_json, model_name, is_current)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
      )
      .run(
        options.meetingId,
        nextVersion,
        options.analysis.summary,
        JSON.stringify(options.analysis.topics),
        JSON.stringify(options.analysis.risks),
        JSON.stringify(options.analysis.follow_up_questions),
        ANALYSIS_MODEL
      );
    const reportId = Number(reportResult.lastInsertRowid);

    let preservedDecisions: Record<string, unknown>[] = [];
    let preservedActions: Record<string, unknown>[] = [];
    let preservedUnresolved: Record<string, unknown>[] = [];

    if (options.preserveConfirmed) {
      preservedDecisions = db
        .prepare(
          `SELECT * FROM decisions
           WHERE meeting_id = ? AND (review_status IN ('confirmed', 'rejected') OR user_modified = 1)`
        )
        .all(options.meetingId);
      preservedActions = db
        .prepare(
          `SELECT * FROM action_items
           WHERE meeting_id = ? AND (review_status IN ('confirmed', 'rejected') OR user_modified = 1 OR status IN ('completed', 'in_progress') OR calendar_event_id IS NOT NULL)`
        )
        .all(options.meetingId);
      preservedUnresolved = db
        .prepare(
          `SELECT * FROM unresolved_points
           WHERE meeting_id = ? AND (is_resolved = 1 OR user_modified = 1)`
        )
        .all(options.meetingId);

      // Delete only unconfirmed, untouched AI-generated items
      db.prepare(
        `DELETE FROM decisions
         WHERE meeting_id = ? AND review_status = 'pending' AND user_modified = 0`
      ).run(options.meetingId);
      db.prepare(
        `DELETE FROM action_items
         WHERE meeting_id = ? AND review_status = 'pending' AND user_modified = 0 AND status = 'pending' AND calendar_event_id IS NULL`
      ).run(options.meetingId);
      db.prepare(
        `DELETE FROM unresolved_points
         WHERE meeting_id = ? AND is_resolved = 0 AND user_modified = 0`
      ).run(options.meetingId);
    } else {
      db.prepare('DELETE FROM decisions WHERE meeting_id = ?').run(options.meetingId);
      db.prepare('DELETE FROM action_items WHERE meeting_id = ?').run(options.meetingId);
      db.prepare('DELETE FROM unresolved_points WHERE meeting_id = ?').run(options.meetingId);
    }

    db.prepare('DELETE FROM evidence_references WHERE meeting_id = ?').run(options.meetingId);

    const insertDecision = db.prepare(
      `INSERT INTO decisions
       (meeting_id, report_id, description, classification, confidence, speaker, timestamp_label, evidence_quote, evidence_line, review_status, user_modified)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0)`
    );
    const insertAction = db.prepare(
      `INSERT INTO action_items
       (task_code, meeting_id, report_id, title, description, owner, deadline, priority, status, classification, confidence, speaker, timestamp_label, evidence_quote, evidence_line, review_status, user_modified, calendar_reminder_minutes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, 'pending', 0, ?)`
    );
    const insertUnresolved = db.prepare(
      `INSERT INTO unresolved_points
       (meeting_id, report_id, description, context, classification, confidence, speaker, timestamp_label, evidence_quote, evidence_line, is_resolved, resolution_note, user_modified)
       VALUES (?, ?, ?, ?, 'unresolved', ?, ?, ?, ?, ?, 0, '', 0)`
    );
    const insertEvidence = db.prepare(
      `INSERT INTO evidence_references
       (meeting_id, entity_type, entity_id, quote_text, speaker, timestamp_label, line_number)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );

    // Re-index evidence for preserved items
    for (const d of preservedDecisions) {
      if (d.evidence_quote) {
        insertEvidence.run(
          options.meetingId,
          'decision',
          Number(d.id),
          String(d.evidence_quote),
          d.speaker ? String(d.speaker) : null,
          d.timestamp_label ? String(d.timestamp_label) : null,
          d.evidence_line ? Number(d.evidence_line) : null
        );
      }
    }
    for (const a of preservedActions) {
      if (a.evidence_quote) {
        insertEvidence.run(
          options.meetingId,
          'action_item',
          Number(a.id),
          String(a.evidence_quote),
          a.speaker ? String(a.speaker) : null,
          a.timestamp_label ? String(a.timestamp_label) : null,
          a.evidence_line ? Number(a.evidence_line) : null
        );
      }
    }
    for (const u of preservedUnresolved) {
      if (u.evidence_quote) {
        insertEvidence.run(
          options.meetingId,
          'unresolved',
          Number(u.id),
          String(u.evidence_quote),
          u.speaker ? String(u.speaker) : null,
          u.timestamp_label ? String(u.timestamp_label) : null,
          u.evidence_line ? Number(u.evidence_line) : null
        );
      }
    }

    let decisionsSaved = 0;
    for (const d of options.analysis.decisions) {
      const isDuplicate = preservedDecisions.some(
        (pd) => textSimilarity(String(pd.description), d.description) >= 0.72
      );
      if (isDuplicate) continue;

      const match = locateEvidenceInTranscript(d.evidence, parsed.lines, d.speaker, d.timestamp);
      const res = insertDecision.run(
        options.meetingId,
        reportId,
        d.description,
        d.classification,
        d.confidence,
        match.speaker,
        match.timestamp,
        d.evidence || null,
        match.line_number
      );
      const entityId = Number(res.lastInsertRowid);
      if (d.evidence) {
        insertEvidence.run(
          options.meetingId,
          'decision',
          entityId,
          d.evidence,
          match.speaker,
          match.timestamp,
          match.line_number
        );
      }
      decisionsSaved += 1;
    }

    const existingTaskCount = Number(
      db.prepare('SELECT COUNT(*) AS cnt FROM action_items WHERE meeting_id = ?').get(options.meetingId)?.cnt || 0
    );
    let seq = existingTaskCount;
    let actionsSaved = 0;
    for (const a of options.analysis.action_items) {
      const isDuplicate = preservedActions.some(
        (pa) => textSimilarity(`${String(pa.title)} ${String(pa.description)}`, `${a.title} ${a.description}`) >= 0.68
      );
      if (isDuplicate) continue;

      seq += 1;
      const taskCode = `MM-${options.meetingId}-${String(seq).padStart(2, '0')}`;
      const match = locateEvidenceInTranscript(a.evidence, parsed.lines, a.speaker, a.timestamp);
      const res = insertAction.run(
        taskCode,
        options.meetingId,
        reportId,
        a.title,
        a.description,
        a.owner,
        a.deadline,
        a.priority,
        a.classification,
        a.confidence,
        match.speaker,
        match.timestamp,
        a.evidence || null,
        match.line_number,
        options.defaultReminderMinutes
      );
      const entityId = Number(res.lastInsertRowid);
      if (a.evidence) {
        insertEvidence.run(
          options.meetingId,
          'action_item',
          entityId,
          a.evidence,
          match.speaker,
          match.timestamp,
          match.line_number
        );
      }
      actionsSaved += 1;
    }

    let unresolvedSaved = 0;
    for (const u of options.analysis.unresolved_points) {
      const isDuplicate = preservedUnresolved.some(
        (pu) => textSimilarity(String(pu.description), u.description) >= 0.72
      );
      if (isDuplicate) continue;

      const match = locateEvidenceInTranscript(u.evidence, parsed.lines, u.speaker, u.timestamp);
      const res = insertUnresolved.run(
        options.meetingId,
        reportId,
        u.description,
        u.context,
        u.confidence,
        match.speaker,
        match.timestamp,
        u.evidence || null,
        match.line_number
      );
      const entityId = Number(res.lastInsertRowid);
      if (u.evidence) {
        insertEvidence.run(
          options.meetingId,
          'unresolved',
          entityId,
          u.evidence,
          match.speaker,
          match.timestamp,
          match.line_number
        );
      }
      unresolvedSaved += 1;
    }

    db.prepare(
      `UPDATE meetings SET status = 'analyzed', last_error = NULL, updated_at = datetime('now') WHERE id = ?`
    ).run(options.meetingId);

    return {
      reportId,
      decisionsSaved,
      actionsSaved,
      unresolvedSaved,
      preservedCount: preservedDecisions.length + preservedActions.length + preservedUnresolved.length,
    };
  });
}

function loadFullMeeting(meetingId: number, userId: number) {
  const meeting = db
    .prepare('SELECT * FROM meetings WHERE id = ? AND user_id = ?')
    .get(meetingId, userId);
  if (!meeting) return null;

  const transcript = db
    .prepare('SELECT * FROM transcripts WHERE meeting_id = ?')
    .get(meetingId);

  const report = db
    .prepare('SELECT * FROM analysis_reports WHERE meeting_id = ? AND is_current = 1 ORDER BY version DESC LIMIT 1')
    .get(meetingId);

  const decisions = db
    .prepare('SELECT * FROM decisions WHERE meeting_id = ? ORDER BY id ASC')
    .all(meetingId);

  const actionItems = db
    .prepare('SELECT * FROM action_items WHERE meeting_id = ? ORDER BY id ASC')
    .all(meetingId);

  const unresolvedPoints = db
    .prepare('SELECT * FROM unresolved_points WHERE meeting_id = ? ORDER BY id ASC')
    .all(meetingId);

  const evidence = db
    .prepare('SELECT * FROM evidence_references WHERE meeting_id = ? ORDER BY line_number ASC, id ASC')
    .all(meetingId);

  return {
    id: Number(meeting.id),
    title: String(meeting.title),
    meeting_date: String(meeting.meeting_date),
    participants: safeJsonParse<string[]>(meeting.participants_json, []),
    source_type: String(meeting.source_type),
    original_filename: meeting.original_filename ? String(meeting.original_filename) : null,
    status: String(meeting.status),
    last_error: meeting.last_error ? String(meeting.last_error) : null,
    calendar_event_id: meeting.calendar_event_id ? String(meeting.calendar_event_id) : null,
    calendar_event_link: meeting.calendar_event_link ? String(meeting.calendar_event_link) : null,
    created_at: String(meeting.created_at),
    updated_at: String(meeting.updated_at),
    transcript: transcript
      ? {
          raw_text: String(transcript.raw_text),
          parsed_lines: safeJsonParse(transcript.parsed_lines_json, []),
          line_count: Number(transcript.line_count),
          has_speakers: Boolean(transcript.has_speakers),
          has_timestamps: Boolean(transcript.has_timestamps),
          updated_at: String(transcript.updated_at),
        }
      : null,
    report: report
      ? {
          id: Number(report.id),
          version: Number(report.version),
          summary: String(report.summary),
          topics: safeJsonParse<string[]>(report.topics_json, []),
          risks: safeJsonParse<string[]>(report.risks_json, []),
          follow_up_questions: safeJsonParse<string[]>(report.follow_up_questions_json, []),
          model_name: String(report.model_name),
          created_at: String(report.created_at),
        }
      : null,
    decisions: decisions.map((d) => ({
      id: Number(d.id),
      meeting_id: Number(d.meeting_id),
      description: String(d.description || ''),
      classification: String(d.classification || 'inferred'),
      confidence: Number(d.confidence),
      speaker: d.speaker ? String(d.speaker) : null,
      timestamp_label: d.timestamp_label ? String(d.timestamp_label) : null,
      evidence_quote: d.evidence_quote ? String(d.evidence_quote) : null,
      evidence_line: d.evidence_line ? Number(d.evidence_line) : null,
      review_status: String(d.review_status || 'pending'),
      user_modified: Boolean(d.user_modified),
      created_at: String(d.created_at || ''),
      updated_at: String(d.updated_at || ''),
    })),
    action_items: actionItems.map((a) => ({
      id: Number(a.id),
      task_code: String(a.task_code || ''),
      meeting_id: Number(a.meeting_id),
      title: String(a.title || ''),
      description: String(a.description || ''),
      owner: a.owner ? String(a.owner) : null,
      deadline: a.deadline ? String(a.deadline) : null,
      priority: String(a.priority || 'normal'),
      status: String(a.status || 'pending'),
      classification: String(a.classification || 'explicit'),
      confidence: Number(a.confidence),
      speaker: a.speaker ? String(a.speaker) : null,
      timestamp_label: a.timestamp_label ? String(a.timestamp_label) : null,
      evidence_quote: a.evidence_quote ? String(a.evidence_quote) : null,
      evidence_line: a.evidence_line ? Number(a.evidence_line) : null,
      review_status: String(a.review_status || 'pending'),
      user_modified: Boolean(a.user_modified),
      calendar_event_id: a.calendar_event_id ? String(a.calendar_event_id) : null,
      calendar_event_link: a.calendar_event_link ? String(a.calendar_event_link) : null,
      calendar_synced_at: a.calendar_synced_at ? String(a.calendar_synced_at) : null,
      calendar_reminder_minutes: Number(a.calendar_reminder_minutes ?? 30),
      created_at: String(a.created_at || ''),
      updated_at: String(a.updated_at || ''),
    })),
    unresolved_points: unresolvedPoints.map((u) => ({
      id: Number(u.id),
      meeting_id: Number(u.meeting_id),
      description: String(u.description || ''),
      context: String(u.context || ''),
      classification: String(u.classification || 'unresolved'),
      confidence: Number(u.confidence),
      speaker: u.speaker ? String(u.speaker) : null,
      timestamp_label: u.timestamp_label ? String(u.timestamp_label) : null,
      evidence_quote: u.evidence_quote ? String(u.evidence_quote) : null,
      evidence_line: u.evidence_line ? Number(u.evidence_line) : null,
      is_resolved: Boolean(u.is_resolved),
      resolution_note: String(u.resolution_note || ''),
      user_modified: Boolean(u.user_modified),
      created_at: String(u.created_at || ''),
      updated_at: String(u.updated_at || ''),
    })),
    evidence_references: evidence,
  };
}

// ============================================================
// AUTHENTICATION ENDPOINTS
// ============================================================

app.post('/api/auth/register', (req: Request, res: Response) => {
  const fullName = typeof req.body?.full_name === 'string' ? req.body.full_name.trim() : '';
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (fullName.length < 2 || fullName.length > 100) {
    res.status(400).json({ error: 'Please enter your full name (2–100 characters).' });
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }
  if (password.length < 8) {
    res.status(400).json({ error: 'Password must be at least 8 characters long.' });
    return;
  }

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }

  const { hash, salt } = hashPassword(password);
  const result = db
    .prepare('INSERT INTO users (full_name, email, password_hash, password_salt) VALUES (?, ?, ?, ?)')
    .run(fullName, email, hash, salt);
  const userId = Number(result.lastInsertRowid);
  const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId)!;
  const session = createSession(userId);
  setSessionCookie(res, session.token, session.expiresAt);

  res.status(201).json({
    token: session.token,
    expires_at: session.expiresAt,
    user: serializeUser(userRow),
  });
});

app.post('/api/auth/login', (req: Request, res: Response) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!email || !password) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }

  const userRow = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!userRow || !verifyPassword(password, String(userRow.password_hash), String(userRow.password_salt))) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  const session = createSession(Number(userRow.id));
  setSessionCookie(res, session.token, session.expiresAt);
  res.json({
    token: session.token,
    expires_at: session.expiresAt,
    user: serializeUser(userRow),
  });
});

// Verify Google OAuth access token directly against Google before issuing a MeetMind session
app.post('/api/auth/google', async (req: Request, res: Response) => {
  try {
    const authHeader = req.headers.authorization;
    const googleToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!googleToken) {
      res.status(401).json({ error: 'Google access token is required.' });
      return;
    }

    const profile = await verifyGoogleAccessToken(googleToken);
    let userRow = db.prepare('SELECT * FROM users WHERE email = ?').get(profile.email);
    if (!userRow) {
      const randomSecret = crypto.randomBytes(32).toString('base64url');
      const { hash, salt } = hashPassword(randomSecret);
      const insert = db
        .prepare('INSERT INTO users (full_name, email, password_hash, password_salt) VALUES (?, ?, ?, ?)')
        .run(profile.name, profile.email, hash, salt);
      userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(insert.lastInsertRowid))!;
    }

    const session = createSession(Number(userRow.id));
    setSessionCookie(res, session.token, session.expiresAt);
    res.json({
      token: session.token,
      expires_at: session.expiresAt,
      user: serializeUser(userRow),
      google_profile: profile,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
    res.status(401).json({ error: msg });
  }
});

app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  if (req.sessionTokenHash) {
    revokeSession(req.sessionTokenHash);
  }
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json({ user: req.user });
});

app.patch('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.id;
  const fullName = typeof req.body?.full_name === 'string' ? req.body.full_name.trim() : req.user!.full_name;
  const thinkingLevel = ['low', 'medium', 'high'].includes(String(req.body?.default_thinking_level))
    ? String(req.body.default_thinking_level)
    : req.user!.default_thinking_level;
  const includeAiSuggestions =
    typeof req.body?.include_ai_suggestions === 'boolean'
      ? req.body.include_ai_suggestions
      : req.user!.include_ai_suggestions;
  const rawReminder = req.body?.default_reminder_minutes;
  const defaultReminderMinutes =
    rawReminder !== undefined && Number.isFinite(Number(rawReminder))
      ? Math.min(Math.max(Math.round(Number(rawReminder)), 0), 40320)
      : req.user!.default_reminder_minutes;

  if (fullName.length < 2 || fullName.length > 100) {
    res.status(400).json({ error: 'Display name must be between 2 and 100 characters.' });
    return;
  }

  db.prepare(
    `UPDATE users
     SET full_name = ?, default_thinking_level = ?, include_ai_suggestions = ?, default_reminder_minutes = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).run(fullName, thinkingLevel, includeAiSuggestions ? 1 : 0, defaultReminderMinutes, userId);

  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(userId)!;
  res.json({ user: serializeUser(updated) });
});

app.post('/api/auth/change-password', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.id;
  const currentPassword = typeof req.body?.current_password === 'string' ? req.body.current_password : '';
  const newPassword = typeof req.body?.new_password === 'string' ? req.body.new_password : '';

  if (newPassword.length < 8) {
    res.status(400).json({ error: 'New password must be at least 8 characters long.' });
    return;
  }

  const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!userRow || !verifyPassword(currentPassword, String(userRow.password_hash), String(userRow.password_salt))) {
    res.status(400).json({ error: 'Current password is incorrect.' });
    return;
  }

  const { hash, salt } = hashPassword(newPassword);
  db.prepare('UPDATE users SET password_hash = ?, password_salt = ?, updated_at = datetime(\'now\') WHERE id = ?').run(
    hash,
    salt,
    userId
  );
  revokeAllUserSessions(userId, req.sessionTokenHash);
  res.json({ ok: true });
});

// ============================================================
// DASHBOARD & STATS
// ============================================================

app.get('/api/dashboard/stats', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.id;

  const totalMeetings = Number(
    db.prepare('SELECT COUNT(*) AS cnt FROM meetings WHERE user_id = ?').get(userId)?.cnt || 0
  );
  const analyzedMeetings = Number(
    db.prepare("SELECT COUNT(*) AS cnt FROM meetings WHERE user_id = ? AND status = 'analyzed'").get(userId)?.cnt || 0
  );

  const totalTasks = Number(
    db.prepare(
      `SELECT COUNT(*) AS cnt FROM action_items a
       JOIN meetings m ON m.id = a.meeting_id
       WHERE m.user_id = ? AND a.status != 'rejected' AND a.review_status != 'rejected'`
    ).get(userId)?.cnt || 0
  );
  const pendingTasks = Number(
    db.prepare(
      `SELECT COUNT(*) AS cnt FROM action_items a
       JOIN meetings m ON m.id = a.meeting_id
       WHERE m.user_id = ? AND a.status IN ('pending', 'in_progress') AND a.review_status != 'rejected'`
    ).get(userId)?.cnt || 0
  );
  const completedTasks = Number(
    db.prepare(
      `SELECT COUNT(*) AS cnt FROM action_items a
       JOIN meetings m ON m.id = a.meeting_id
       WHERE m.user_id = ? AND a.status = 'completed' AND a.review_status != 'rejected'`
    ).get(userId)?.cnt || 0
  );
  const syncedCalendarTasks = Number(
    db.prepare(
      `SELECT COUNT(*) AS cnt FROM action_items a
       JOIN meetings m ON m.id = a.meeting_id
       WHERE m.user_id = ? AND a.calendar_event_id IS NOT NULL`
    ).get(userId)?.cnt || 0
  );

  const decisionsExplicit = Number(
    db.prepare(
      `SELECT COUNT(*) AS cnt FROM decisions d
       JOIN meetings m ON m.id = d.meeting_id
       WHERE m.user_id = ? AND d.classification = 'explicit' AND d.review_status != 'rejected'`
    ).get(userId)?.cnt || 0
  );
  const decisionsInferred = Number(
    db.prepare(
      `SELECT COUNT(*) AS cnt FROM decisions d
       JOIN meetings m ON m.id = d.meeting_id
       WHERE m.user_id = ? AND d.classification = 'inferred' AND d.review_status != 'rejected'`
    ).get(userId)?.cnt || 0
  );
  const decisionsSuggestions = Number(
    db.prepare(
      `SELECT COUNT(*) AS cnt FROM decisions d
       JOIN meetings m ON m.id = d.meeting_id
       WHERE m.user_id = ? AND d.classification = 'ai_suggestion' AND d.review_status != 'rejected'`
    ).get(userId)?.cnt || 0
  );

  const unresolvedCount = Number(
    db.prepare(
      `SELECT COUNT(*) AS cnt FROM unresolved_points u
       JOIN meetings m ON m.id = u.meeting_id
       WHERE m.user_id = ? AND u.is_resolved = 0`
    ).get(userId)?.cnt || 0
  );

  const missingOwnerCount = Number(
    db.prepare(
      `SELECT COUNT(*) AS cnt FROM action_items a
       JOIN meetings m ON m.id = a.meeting_id
       WHERE m.user_id = ? AND (a.owner IS NULL OR TRIM(a.owner) = '') AND a.status != 'rejected' AND a.review_status != 'rejected'`
    ).get(userId)?.cnt || 0
  );

  const missingDeadlineCount = Number(
    db.prepare(
      `SELECT COUNT(*) AS cnt FROM action_items a
       JOIN meetings m ON m.id = a.meeting_id
       WHERE m.user_id = ? AND (a.deadline IS NULL OR TRIM(a.deadline) = '') AND a.status != 'rejected' AND a.review_status != 'rejected'`
    ).get(userId)?.cnt || 0
  );

  const recentMeetings = db
    .prepare(
      `SELECT m.*,
        (SELECT COUNT(*) FROM decisions d WHERE d.meeting_id = m.id AND d.review_status != 'rejected') AS decisions_count,
        (SELECT COUNT(*) FROM action_items a WHERE a.meeting_id = m.id AND a.status != 'rejected' AND a.review_status != 'rejected') AS action_items_count,
        (SELECT COUNT(*) FROM unresolved_points u WHERE u.meeting_id = m.id AND u.is_resolved = 0) AS unresolved_count,
        (SELECT r.summary FROM analysis_reports r WHERE r.meeting_id = m.id AND r.is_current = 1 LIMIT 1) AS summary
       FROM meetings m
       WHERE m.user_id = ?
       ORDER BY m.meeting_date DESC, m.id DESC
       LIMIT 8`
    )
    .all(userId)
    .map((row) => ({
      id: Number(row.id),
      title: String(row.title),
      meeting_date: String(row.meeting_date),
      status: String(row.status),
      source_type: String(row.source_type),
      decisions_count: Number(row.decisions_count || 0),
      action_items_count: Number(row.action_items_count || 0),
      unresolved_count: Number(row.unresolved_count || 0),
      summary: row.summary ? String(row.summary) : null,
      updated_at: String(row.updated_at),
    }));

  res.json({
    total_meetings: totalMeetings,
    analyzed_meetings: analyzedMeetings,
    total_tasks: totalTasks,
    pending_tasks: pendingTasks,
    completed_tasks: completedTasks,
    synced_calendar_tasks: syncedCalendarTasks,
    decisions_identified: decisionsExplicit + decisionsInferred + decisionsSuggestions,
    decisions_explicit: decisionsExplicit,
    decisions_inferred: decisionsInferred,
    decisions_suggestions: decisionsSuggestions,
    unresolved_points: unresolvedCount,
    missing_owners: missingOwnerCount,
    missing_deadlines: missingDeadlineCount,
    recent_meetings: recentMeetings,
  });
});

// ============================================================
// FILE EXTRACTION & REAL AUDIO TRANSCRIPTION
// ============================================================

app.post('/api/meetings/extract-file', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  uploadDoc.single('file')(req, res, async (err: unknown) => {
    if (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'File upload failed.' });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'Please select a .txt, .pdf, or .docx file to upload.' });
      return;
    }
    try {
      const text = await extractTranscriptFromDocument(
        req.file.buffer,
        req.file.originalname,
        req.file.mimetype
      );
      const parsed = parseTranscriptText(text);
      res.json({
        filename: req.file.originalname,
        text,
        line_count: parsed.line_count,
        has_speakers: parsed.has_speakers,
        has_timestamps: parsed.has_timestamps,
      });
    } catch (extractErr) {
      res.status(400).json({
        error: extractErr instanceof Error ? extractErr.message : 'Failed to extract transcript text.',
      });
    }
  });
});

app.post('/api/meetings/transcribe-audio', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  uploadAudio.single('file')(req, res, async (err: unknown) => {
    if (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Audio upload failed.' });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'Please upload a supported audio recording file.' });
      return;
    }

    const userId = req.user!.id;
    const jobId = typeof req.body?.job_id === 'string' ? req.body.job_id : `transcribe-${Date.now()}`;
    const mimeType = inferAudioMimeType(req.file.originalname, req.file.mimetype);

    emitUserEvent(userId, {
      type: 'transcription:started',
      job_id: jobId,
      progress: 15,
      message: `Received ${req.file.originalname} (${Math.round(req.file.size / 1024)} KB). Preparing audio stream.`,
      meta: { filename: req.file.originalname, mime_type: mimeType },
    });

    try {
      emitUserEvent(userId, {
        type: 'transcription:processing',
        job_id: jobId,
        progress: 50,
        message: `Transcribing speech using ${TRANSCRIBE_MODEL}...`,
      });

      const transcriptText = await transcribeAudioWithGroq(req.file.buffer, mimeType, req.file.originalname);
      const parsed = parseTranscriptText(transcriptText);

      emitUserEvent(userId, {
        type: 'transcription:completed',
        job_id: jobId,
        progress: 100,
        message: `Transcription complete (${parsed.line_count} segments extracted).`,
        meta: {
          line_count: parsed.line_count,
          has_speakers: parsed.has_speakers,
          has_timestamps: parsed.has_timestamps,
        },
      });

      res.json({
        filename: req.file.originalname,
        model: TRANSCRIBE_MODEL,
        text: transcriptText,
        line_count: parsed.line_count,
        has_speakers: parsed.has_speakers,
        has_timestamps: parsed.has_timestamps,
      });
    } catch (transcribeErr) {
      const msg = transcribeErr instanceof Error ? transcribeErr.message : 'Audio transcription failed.';
      emitUserEvent(userId, {
        type: 'transcription:error',
        job_id: jobId,
        progress: 0,
        message: msg,
      });
      res.status(502).json({ error: msg });
    }
  });
});

// ============================================================
// MEETINGS CRUD & ANALYSIS
// ============================================================

app.get('/api/meetings', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.id;
  const rows = db
    .prepare(
      `SELECT m.*,
        (SELECT COUNT(*) FROM decisions d WHERE d.meeting_id = m.id AND d.review_status != 'rejected') AS decisions_count,
        (SELECT COUNT(*) FROM action_items a WHERE a.meeting_id = m.id AND a.status != 'rejected' AND a.review_status != 'rejected') AS action_items_count,
        (SELECT COUNT(*) FROM unresolved_points u WHERE u.meeting_id = m.id AND u.is_resolved = 0) AS unresolved_count,
        (SELECT r.summary FROM analysis_reports r WHERE r.meeting_id = m.id AND r.is_current = 1 LIMIT 1) AS summary,
        (SELECT t.line_count FROM transcripts t WHERE t.meeting_id = m.id) AS line_count
       FROM meetings m
       WHERE m.user_id = ?
       ORDER BY m.meeting_date DESC, m.id DESC`
    )
    .all(userId);

  res.json({
    meetings: rows.map((row) => ({
      id: Number(row.id),
      title: String(row.title),
      meeting_date: String(row.meeting_date),
      participants: safeJsonParse<string[]>(row.participants_json, []),
      source_type: String(row.source_type),
      original_filename: row.original_filename ? String(row.original_filename) : null,
      status: String(row.status),
      calendar_event_id: row.calendar_event_id ? String(row.calendar_event_id) : null,
      calendar_event_link: row.calendar_event_link ? String(row.calendar_event_link) : null,
      decisions_count: Number(row.decisions_count || 0),
      action_items_count: Number(row.action_items_count || 0),
      unresolved_count: Number(row.unresolved_count || 0),
      line_count: Number(row.line_count || 0),
      summary: row.summary ? String(row.summary) : null,
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    })),
  });
});

app.post('/api/meetings', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.id;
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const meetingDate =
    typeof req.body?.meeting_date === 'string' && req.body.meeting_date.trim()
      ? req.body.meeting_date.trim()
      : new Date().toISOString().slice(0, 10);
  const rawTranscript = typeof req.body?.transcript === 'string' ? req.body.transcript.trim() : '';
  const sourceType = ['paste', 'document', 'audio', 'calendar'].includes(String(req.body?.source_type))
    ? String(req.body.source_type)
    : 'paste';
  const originalFilename =
    typeof req.body?.original_filename === 'string' ? req.body.original_filename.slice(0, 255) : null;
  const calendarEventId =
    typeof req.body?.calendar_event_id === 'string' ? req.body.calendar_event_id.slice(0, 255) : null;
  const calendarEventLink =
    typeof req.body?.calendar_event_link === 'string' && /^https?:\/\//i.test(req.body.calendar_event_link)
      ? req.body.calendar_event_link.slice(0, 500)
      : null;

  let participants: string[] = [];
  if (Array.isArray(req.body?.participants)) {
    participants = req.body.participants.map((p: unknown) => String(p).trim()).filter(Boolean).slice(0, 50);
  } else if (typeof req.body?.participants === 'string') {
    participants = req.body.participants
      .split(',')
      .map((p: string) => p.trim())
      .filter(Boolean)
      .slice(0, 50);
  }

  if (title.length < 2 || title.length > 200) {
    res.status(400).json({ error: 'Meeting title is required (2–200 characters).' });
    return;
  }
  if (!rawTranscript || rawTranscript.length < 10) {
    res.status(400).json({ error: 'Please provide a meeting transcript (at least 10 characters).' });
    return;
  }

  const parsed = parseTranscriptText(rawTranscript);

  const meetingId = runInTransaction(() => {
    const insertMeeting = db
      .prepare(
        `INSERT INTO meetings
         (user_id, title, meeting_date, participants_json, source_type, original_filename, status, calendar_event_id, calendar_event_link)
         VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?)`
      )
      .run(
        userId,
        title,
        meetingDate,
        JSON.stringify(participants),
        sourceType,
        originalFilename,
        calendarEventId,
        calendarEventLink
      );
    const id = Number(insertMeeting.lastInsertRowid);

    db.prepare(
      `INSERT INTO transcripts (meeting_id, raw_text, parsed_lines_json, line_count, has_speakers, has_timestamps)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      rawTranscript,
      JSON.stringify(parsed.lines),
      parsed.line_count,
      parsed.has_speakers ? 1 : 0,
      parsed.has_timestamps ? 1 : 0
    );

    return id;
  });

  res.status(201).json({ meeting: loadFullMeeting(meetingId, userId) });
});

app.get('/api/meetings/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const id = parseIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid meeting ID.' });
    return;
  }
  const meeting = loadFullMeeting(id, req.user!.id);
  if (!meeting) {
    res.status(404).json({ error: 'Meeting not found.' });
    return;
  }
  res.json({ meeting });
});

app.patch('/api/meetings/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const id = parseIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid meeting ID.' });
    return;
  }
  const existing = db.prepare('SELECT * FROM meetings WHERE id = ? AND user_id = ?').get(id, req.user!.id);
  if (!existing) {
    res.status(404).json({ error: 'Meeting not found.' });
    return;
  }
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : String(existing.title);
  const meetingDate =
    typeof req.body?.meeting_date === 'string' && req.body.meeting_date.trim()
      ? req.body.meeting_date.trim()
      : String(existing.meeting_date);
  const participants = Array.isArray(req.body?.participants)
    ? req.body.participants.map((p: unknown) => String(p).trim()).filter(Boolean)
    : safeJsonParse<string[]>(existing.participants_json, []);

  db.prepare(
    "UPDATE meetings SET title = ?, meeting_date = ?, participants_json = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?"
  ).run(title, meetingDate, JSON.stringify(participants), id, req.user!.id);

  res.json({ meeting: loadFullMeeting(id, req.user!.id) });
});

app.delete('/api/meetings/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const id = parseIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid meeting ID.' });
    return;
  }
  const info = db.prepare('DELETE FROM meetings WHERE id = ? AND user_id = ?').run(id, req.user!.id);
  if (Number(info.changes) === 0) {
    res.status(404).json({ error: 'Meeting not found.' });
    return;
  }
  res.json({ ok: true });
});

app.put('/api/meetings/:id/transcript', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const id = parseIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid meeting ID.' });
    return;
  }
  const meeting = db.prepare('SELECT id FROM meetings WHERE id = ? AND user_id = ?').get(id, req.user!.id);
  if (!meeting) {
    res.status(404).json({ error: 'Meeting not found.' });
    return;
  }
  const rawText = typeof req.body?.raw_text === 'string' ? req.body.raw_text.trim() : '';
  if (rawText.length < 10) {
    res.status(400).json({ error: 'Transcript text must be at least 10 characters.' });
    return;
  }
  const parsed = parseTranscriptText(rawText);
  db.prepare(
    `UPDATE transcripts
     SET raw_text = ?, parsed_lines_json = ?, line_count = ?, has_speakers = ?, has_timestamps = ?, updated_at = datetime('now')
     WHERE meeting_id = ?`
  ).run(rawText, JSON.stringify(parsed.lines), parsed.line_count, parsed.has_speakers ? 1 : 0, parsed.has_timestamps ? 1 : 0, id);
  db.prepare("UPDATE meetings SET updated_at = datetime('now') WHERE id = ?").run(id);

  res.json({ meeting: loadFullMeeting(id, req.user!.id) });
});

async function handleMeetingAnalysis(req: AuthenticatedRequest, res: Response, preserveConfirmed: boolean) {
  const id = parseIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid meeting ID.' });
    return;
  }
  const userId = req.user!.id;
  const meeting = db.prepare('SELECT * FROM meetings WHERE id = ? AND user_id = ?').get(id, userId);
  if (!meeting) {
    res.status(404).json({ error: 'Meeting not found.' });
    return;
  }
  const transcript = db.prepare('SELECT * FROM transcripts WHERE meeting_id = ?').get(id);
  if (!transcript || !String(transcript.raw_text).trim()) {
    res.status(400).json({ error: 'This meeting has no transcript to analyze.' });
    return;
  }

  const jobId = typeof req.body?.job_id === 'string' ? req.body.job_id : `meeting-${id}-${Date.now()}`;
  const rawText = String(transcript.raw_text);
  const parsed = parseTranscriptText(rawText);

  db.prepare("UPDATE meetings SET status = 'processing', last_error = NULL, updated_at = datetime('now') WHERE id = ?").run(id);

  emitUserEvent(userId, {
    type: 'analysis:started',
    job_id: jobId,
    meeting_id: id,
    progress: 10,
    message: preserveConfirmed
      ? 'Starting regeneration while preserving user-confirmed items.'
      : 'Starting structured meeting conversation analysis.',
  });

  emitUserEvent(userId, {
    type: 'analysis:parsing',
    job_id: jobId,
    meeting_id: id,
    progress: 25,
    message: `Parsed ${parsed.line_count} transcript line(s)${parsed.has_speakers ? ' with speaker labels' : ''}${parsed.has_timestamps ? ' and timestamps' : ''}.`,
  });

  try {
    const thinkingLevel = (['low', 'medium', 'high'].includes(req.user!.default_thinking_level)
      ? req.user!.default_thinking_level
      : 'medium') as 'low' | 'medium' | 'high';

    emitUserEvent(userId, {
      type: 'analysis:groq_running',
      job_id: jobId,
      meeting_id: id,
      progress: 48,
      message: `Analyzing conversation context with ${ANALYSIS_MODEL} (${thinkingLevel} reasoning)...`,
    });

    const analysis = await analyzeTranscriptWithGroq({
      title: String(meeting.title),
      meetingDate: String(meeting.meeting_date),
      participants: safeJsonParse<string[]>(meeting.participants_json, []),
      transcriptText: rawText,
      thinkingLevel,
      includeAiSuggestions: req.user!.include_ai_suggestions,
    });

    emitUserEvent(userId, {
      type: 'analysis:validating',
      job_id: jobId,
      meeting_id: id,
      progress: 72,
      message: `Validated ${analysis.decisions.length} decision candidate(s), ${analysis.action_items.length} action item(s), and ${analysis.unresolved_points.length} unresolved point(s).`,
    });

    emitUserEvent(userId, {
      type: 'analysis:linking_evidence',
      job_id: jobId,
      meeting_id: id,
      progress: 86,
      message: 'Linking extracted quotes back to exact transcript lines and speakers.',
    });

    emitUserEvent(userId, {
      type: 'analysis:persisting',
      job_id: jobId,
      meeting_id: id,
      progress: 94,
      message: preserveConfirmed
        ? 'Saving updated report while protecting confirmed decisions and tasks.'
        : 'Saving evidence-backed report to database.',
    });

    const saved = persistMeetingAnalysis({
      meetingId: id,
      userId,
      analysis,
      rawTranscript: rawText,
      preserveConfirmed,
      defaultReminderMinutes: req.user!.default_reminder_minutes,
    });

    emitUserEvent(userId, {
      type: 'analysis:completed',
      job_id: jobId,
      meeting_id: id,
      progress: 100,
      message: preserveConfirmed
        ? `Regeneration complete. Preserved ${saved.preservedCount} confirmed/edited item(s).`
        : 'Meeting analysis complete.',
      meta: saved,
    });

    res.json({
      meeting: loadFullMeeting(id, userId),
      meta: saved,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'AI analysis failed.';
    db.prepare("UPDATE meetings SET status = 'error', last_error = ?, updated_at = datetime('now') WHERE id = ?").run(
      msg,
      id
    );
    emitUserEvent(userId, {
      type: 'analysis:error',
      job_id: jobId,
      meeting_id: id,
      progress: 0,
      message: msg,
    });
    res.status(502).json({ error: msg });
  }
}

app.post('/api/meetings/:id/analyze', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  void handleMeetingAnalysis(req, res, false);
});

app.post('/api/meetings/:id/regenerate', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  void handleMeetingAnalysis(req, res, true);
});

// ============================================================
// REPORT & EXPORT
// ============================================================

app.get('/api/meetings/:id/report', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const id = parseIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid meeting ID.' });
    return;
  }
  const full = loadFullMeeting(id, req.user!.id);
  if (!full) {
    res.status(404).json({ error: 'Meeting not found.' });
    return;
  }
  res.json({ report_bundle: full });
});

app.get('/api/meetings/:id/export', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const id = parseIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid meeting ID.' });
    return;
  }
  const full = loadFullMeeting(id, req.user!.id);
  if (!full) {
    res.status(404).json({ error: 'Meeting not found.' });
    return;
  }

  const format = String(req.query.format || 'json').toLowerCase();
  const safeSlug = full.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48) || 'meeting-report';

  if (format === 'csv') {
    const header = [
      'Record Type',
      'Task ID',
      'Title / Topic',
      'Description',
      'Classification',
      'Owner',
      'Deadline',
      'Priority',
      'Status / Review',
      'Confidence',
      'Speaker',
      'Timestamp',
      'Transcript Line',
      'Evidence Quote',
    ];
    const rows: string[][] = [header];

    for (const d of full.decisions) {
      rows.push([
        'Decision',
        `DEC-${d.id}`,
        '',
        String(d.description),
        String(d.classification),
        '',
        '',
        '',
        String(d.review_status),
        String(d.confidence),
        String(d.speaker || ''),
        String(d.timestamp_label || ''),
        String(d.evidence_line || ''),
        String(d.evidence_quote || ''),
      ]);
    }
    for (const a of full.action_items) {
      rows.push([
        'Action Item',
        String(a.task_code),
        String(a.title),
        String(a.description),
        String(a.classification),
        a.owner ? String(a.owner) : 'Unassigned',
        a.deadline ? String(a.deadline) : 'Not specified',
        String(a.priority),
        `${String(a.status)} (${String(a.review_status)})`,
        String(a.confidence),
        String(a.speaker || ''),
        String(a.timestamp_label || ''),
        String(a.evidence_line || ''),
        String(a.evidence_quote || ''),
      ]);
    }
    for (const u of full.unresolved_points) {
      rows.push([
        'Unresolved Point',
        `UNR-${u.id}`,
        '',
        String(u.description),
        'unresolved',
        '',
        '',
        '',
        u.is_resolved ? 'resolved' : 'open',
        String(u.confidence),
        String(u.speaker || ''),
        String(u.timestamp_label || ''),
        String(u.evidence_line || ''),
        String(u.evidence_quote || ''),
      ]);
    }

    const csvBody = rows.map((r) => r.map(csvEscape).join(',')).join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}.csv"`);
    res.send(csvBody);
    return;
  }

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}.json"`);
  res.send(JSON.stringify(full, null, 2));
});

app.get('/api/export/workspace', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.id;
  const ids = db.prepare('SELECT id FROM meetings WHERE user_id = ? ORDER BY meeting_date DESC').all(userId);
  const meetings = ids.map((r) => loadFullMeeting(Number(r.id), userId)).filter(Boolean);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="meetmind-workspace-export.json"');
  res.send(JSON.stringify({ exported_at: new Date().toISOString(), meetings }, null, 2));
});

// ============================================================
// ACTION ITEMS, DECISIONS, UNRESOLVED & EVIDENCE
// ============================================================

app.get('/api/action-items', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.id;
  const rows = db
    .prepare(
      `SELECT a.*, m.title AS meeting_title, m.meeting_date
       FROM action_items a
       JOIN meetings m ON m.id = a.meeting_id
       WHERE m.user_id = ?
       ORDER BY m.meeting_date DESC, a.id DESC`
    )
    .all(userId);

  res.json({
    action_items: rows.map((a) => ({
      ...a,
      id: Number(a.id),
      meeting_id: Number(a.meeting_id),
      confidence: Number(a.confidence),
      evidence_line: a.evidence_line ? Number(a.evidence_line) : null,
      user_modified: Boolean(a.user_modified),
      calendar_reminder_minutes: Number(a.calendar_reminder_minutes ?? 30),
    })),
  });
});

app.patch('/api/action-items/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const id = parseIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid action item ID.' });
    return;
  }
  const existing = db
    .prepare(
      `SELECT a.* FROM action_items a
       JOIN meetings m ON m.id = a.meeting_id
       WHERE a.id = ? AND m.user_id = ?`
    )
    .get(id, req.user!.id);
  if (!existing) {
    res.status(404).json({ error: 'Action item not found.' });
    return;
  }

  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : String(existing.title);
  const description = typeof req.body?.description === 'string' ? req.body.description.trim() : String(existing.description);
  const owner =
    req.body?.owner === null
      ? null
      : typeof req.body?.owner === 'string'
        ? req.body.owner.trim() || null
        : existing.owner
          ? String(existing.owner)
          : null;
  const deadline =
    req.body?.deadline === null
      ? null
      : typeof req.body?.deadline === 'string'
        ? req.body.deadline.trim() || null
        : existing.deadline
          ? String(existing.deadline)
          : null;
  const priority = ['high', 'normal', 'low'].includes(String(req.body?.priority))
    ? String(req.body.priority)
    : String(existing.priority);
  const status = ['pending', 'in_progress', 'completed', 'rejected'].includes(String(req.body?.status))
    ? String(req.body.status)
    : String(existing.status);
  const reviewStatus = ['pending', 'confirmed', 'rejected'].includes(String(req.body?.review_status))
    ? String(req.body.review_status)
    : String(existing.review_status);
  const reminderMinutes =
    req.body?.calendar_reminder_minutes !== undefined && Number.isFinite(Number(req.body.calendar_reminder_minutes))
      ? Math.min(Math.max(Math.round(Number(req.body.calendar_reminder_minutes)), 0), 40320)
      : Number(existing.calendar_reminder_minutes ?? 30);

  db.prepare(
    `UPDATE action_items
     SET title = ?, description = ?, owner = ?, deadline = ?, priority = ?, status = ?, review_status = ?, calendar_reminder_minutes = ?, user_modified = 1, updated_at = datetime('now')
     WHERE id = ?`
  ).run(title, description, owner, deadline, priority, status, reviewStatus, reminderMinutes, id);

  const updated = db
    .prepare(
      `SELECT a.*, m.title AS meeting_title, m.meeting_date
       FROM action_items a
       JOIN meetings m ON m.id = a.meeting_id
       WHERE a.id = ?`
    )
    .get(id)!;

  res.json({
    action_item: {
      ...updated,
      id: Number(updated.id),
      meeting_id: Number(updated.meeting_id),
      confidence: Number(updated.confidence),
      evidence_line: updated.evidence_line ? Number(updated.evidence_line) : null,
      user_modified: Boolean(updated.user_modified),
      calendar_reminder_minutes: Number(updated.calendar_reminder_minutes ?? 30),
    },
  });
});

app.delete('/api/action-items/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const id = parseIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid action item ID.' });
    return;
  }
  const existing = db
    .prepare(
      `SELECT a.id FROM action_items a
       JOIN meetings m ON m.id = a.meeting_id
       WHERE a.id = ? AND m.user_id = ?`
    )
    .get(id, req.user!.id);
  if (!existing) {
    res.status(404).json({ error: 'Action item not found.' });
    return;
  }
  db.prepare('DELETE FROM action_items WHERE id = ?').run(id);
  res.json({ ok: true });
});

app.get('/api/decisions', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.id;
  const rows = db
    .prepare(
      `SELECT d.*, m.title AS meeting_title, m.meeting_date
       FROM decisions d
       JOIN meetings m ON m.id = d.meeting_id
       WHERE m.user_id = ?
       ORDER BY m.meeting_date DESC, d.id DESC`
    )
    .all(userId);

  res.json({
    decisions: rows.map((d) => ({
      ...d,
      id: Number(d.id),
      meeting_id: Number(d.meeting_id),
      confidence: Number(d.confidence),
      evidence_line: d.evidence_line ? Number(d.evidence_line) : null,
      user_modified: Boolean(d.user_modified),
    })),
  });
});

app.patch('/api/decisions/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const id = parseIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid decision ID.' });
    return;
  }
  const existing = db
    .prepare(
      `SELECT d.* FROM decisions d
       JOIN meetings m ON m.id = d.meeting_id
       WHERE d.id = ? AND m.user_id = ?`
    )
    .get(id, req.user!.id);
  if (!existing) {
    res.status(404).json({ error: 'Decision not found.' });
    return;
  }
  const description = typeof req.body?.description === 'string' ? req.body.description.trim() : String(existing.description);
  const classification = ['explicit', 'inferred', 'ai_suggestion', 'unresolved'].includes(String(req.body?.classification))
    ? String(req.body.classification)
    : String(existing.classification);
  const reviewStatus = ['pending', 'confirmed', 'rejected'].includes(String(req.body?.review_status))
    ? String(req.body.review_status)
    : String(existing.review_status);

  db.prepare(
    `UPDATE decisions
     SET description = ?, classification = ?, review_status = ?, user_modified = 1, updated_at = datetime('now')
     WHERE id = ?`
  ).run(description, classification, reviewStatus, id);

  const updated = db
    .prepare(
      `SELECT d.*, m.title AS meeting_title, m.meeting_date
       FROM decisions d
       JOIN meetings m ON m.id = d.meeting_id
       WHERE d.id = ?`
    )
    .get(id)!;

  res.json({
    decision: {
      ...updated,
      id: Number(updated.id),
      meeting_id: Number(updated.meeting_id),
      confidence: Number(updated.confidence),
      evidence_line: updated.evidence_line ? Number(updated.evidence_line) : null,
      user_modified: Boolean(updated.user_modified),
    },
  });
});

app.delete('/api/decisions/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const id = parseIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid decision ID.' });
    return;
  }
  const existing = db
    .prepare(
      `SELECT d.id FROM decisions d
       JOIN meetings m ON m.id = d.meeting_id
       WHERE d.id = ? AND m.user_id = ?`
    )
    .get(id, req.user!.id);
  if (!existing) {
    res.status(404).json({ error: 'Decision not found.' });
    return;
  }
  db.prepare('DELETE FROM decisions WHERE id = ?').run(id);
  res.json({ ok: true });
});

app.get('/api/unresolved', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.id;
  const rows = db
    .prepare(
      `SELECT u.*, m.title AS meeting_title, m.meeting_date
       FROM unresolved_points u
       JOIN meetings m ON m.id = u.meeting_id
       WHERE m.user_id = ?
       ORDER BY u.is_resolved ASC, m.meeting_date DESC, u.id DESC`
    )
    .all(userId);

  res.json({
    unresolved_points: rows.map((u) => ({
      ...u,
      id: Number(u.id),
      meeting_id: Number(u.meeting_id),
      confidence: Number(u.confidence),
      evidence_line: u.evidence_line ? Number(u.evidence_line) : null,
      is_resolved: Boolean(u.is_resolved),
      user_modified: Boolean(u.user_modified),
    })),
  });
});

app.patch('/api/unresolved/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const id = parseIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid unresolved point ID.' });
    return;
  }
  const existing = db
    .prepare(
      `SELECT u.* FROM unresolved_points u
       JOIN meetings m ON m.id = u.meeting_id
       WHERE u.id = ? AND m.user_id = ?`
    )
    .get(id, req.user!.id);
  if (!existing) {
    res.status(404).json({ error: 'Unresolved point not found.' });
    return;
  }
  const isResolved =
    typeof req.body?.is_resolved === 'boolean' ? req.body.is_resolved : Boolean(existing.is_resolved);
  const resolutionNote =
    typeof req.body?.resolution_note === 'string' ? req.body.resolution_note.trim() : String(existing.resolution_note || '');

  db.prepare(
    `UPDATE unresolved_points
     SET is_resolved = ?, resolution_note = ?, user_modified = 1, updated_at = datetime('now')
     WHERE id = ?`
  ).run(isResolved ? 1 : 0, resolutionNote, id);

  const updated = db
    .prepare(
      `SELECT u.*, m.title AS meeting_title, m.meeting_date
       FROM unresolved_points u
       JOIN meetings m ON m.id = u.meeting_id
       WHERE u.id = ?`
    )
    .get(id)!;

  res.json({
    unresolved_point: {
      ...updated,
      id: Number(updated.id),
      meeting_id: Number(updated.meeting_id),
      confidence: Number(updated.confidence),
      evidence_line: updated.evidence_line ? Number(updated.evidence_line) : null,
      is_resolved: Boolean(updated.is_resolved),
      user_modified: Boolean(updated.user_modified),
    },
  });
});

app.delete('/api/unresolved/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const id = parseIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid unresolved point ID.' });
    return;
  }
  const existing = db
    .prepare(
      `SELECT u.id FROM unresolved_points u
       JOIN meetings m ON m.id = u.meeting_id
       WHERE u.id = ? AND m.user_id = ?`
    )
    .get(id, req.user!.id);
  if (!existing) {
    res.status(404).json({ error: 'Unresolved point not found.' });
    return;
  }
  db.prepare('DELETE FROM unresolved_points WHERE id = ?').run(id);
  res.json({ ok: true });
});

app.get('/api/evidence/:meetingId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const meetingId = parseIntId(req.params.meetingId);
  if (!meetingId) {
    res.status(400).json({ error: 'Invalid meeting ID.' });
    return;
  }
  const meeting = db.prepare('SELECT id FROM meetings WHERE id = ? AND user_id = ?').get(meetingId, req.user!.id);
  if (!meeting) {
    res.status(404).json({ error: 'Meeting not found.' });
    return;
  }
  const evidence = db
    .prepare('SELECT * FROM evidence_references WHERE meeting_id = ? ORDER BY line_number ASC, id ASC')
    .all(meetingId);
  res.json({ evidence_references: evidence });
});

// ============================================================
// GOOGLE CALENDAR INTEGRATION PROXY
// ============================================================

app.get('/api/calendar/events', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const googleToken = getGoogleCalendarToken(req);
  if (!googleToken) {
    res.status(401).json({ error: 'Google Calendar is not connected. Please connect your Google account.' });
    return;
  }
  try {
    const daysAhead = Number(req.query.days || 30);
    const events = await fetchUpcomingCalendarEvents(googleToken, {
      maxResults: 30,
      daysAhead: Number.isFinite(daysAhead) ? daysAhead : 30,
    });
    res.json({ events });
  } catch (err) {
    const status = (err as Error & { status?: number }).status || 502;
    res.status(status).json({
      error: err instanceof Error ? err.message : 'Failed to fetch upcoming calendar meetings.',
    });
  }
});

app.post('/api/calendar/push-action-item/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const googleToken = getGoogleCalendarToken(req);
  if (!googleToken) {
    res.status(401).json({ error: 'Google Calendar is not connected. Please connect your Google account.' });
    return;
  }
  const id = parseIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid action item ID.' });
    return;
  }
  const row = db
    .prepare(
      `SELECT a.*, m.title AS meeting_title, m.meeting_date
       FROM action_items a
       JOIN meetings m ON m.id = a.meeting_id
       WHERE a.id = ? AND m.user_id = ?`
    )
    .get(id, req.user!.id);
  if (!row) {
    res.status(404).json({ error: 'Action item not found.' });
    return;
  }

  const reminderMinutes =
    req.body?.reminder_minutes !== undefined && Number.isFinite(Number(req.body.reminder_minutes))
      ? Math.min(Math.max(Math.round(Number(req.body.reminder_minutes)), 0), 40320)
      : Number(row.calendar_reminder_minutes ?? req.user!.default_reminder_minutes ?? 30);
  const explicitDate = typeof req.body?.date_override === 'string' ? req.body.date_override.trim() : null;
  const explicitTime = typeof req.body?.time_override === 'string' ? req.body.time_override.trim() : null;

  try {
    const result = await upsertActionItemCalendarEvent(googleToken, {
      taskCode: String(row.task_code),
      title: String(row.title),
      description: String(row.description || ''),
      owner: row.owner ? String(row.owner) : null,
      deadline: row.deadline ? String(row.deadline) : null,
      priority: String(row.priority || 'normal'),
      meetingTitle: String(row.meeting_title),
      meetingDate: String(row.meeting_date),
      evidenceQuote: row.evidence_quote ? String(row.evidence_quote) : null,
      reminderMinutes,
      existingEventId: row.calendar_event_id ? String(row.calendar_event_id) : null,
      explicitDateOverride: explicitDate,
      explicitTimeOverride: explicitTime,
    });

    db.prepare(
      `UPDATE action_items
       SET calendar_event_id = ?, calendar_event_link = ?, calendar_synced_at = datetime('now'), calendar_reminder_minutes = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(result.id, result.htmlLink, reminderMinutes, id);

    emitUserEvent(req.user!.id, {
      type: 'calendar:synced',
      meeting_id: Number(row.meeting_id),
      message: `Synced "${String(row.title)}" to Google Calendar (${result.startSummary}, ${reminderMinutes} min reminder).`,
    });

    res.json({
      event_id: result.id,
      event_link: result.htmlLink,
      start_summary: result.startSummary,
      reminder_minutes: reminderMinutes,
    });
  } catch (err) {
    const status = (err as Error & { status?: number }).status || 502;
    res.status(status).json({
      error: err instanceof Error ? err.message : 'Failed to push action item to Google Calendar.',
    });
  }
});

app.post('/api/calendar/push-meeting-actions/:meetingId', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const googleToken = getGoogleCalendarToken(req);
  if (!googleToken) {
    res.status(401).json({ error: 'Google Calendar is not connected. Please connect your Google account.' });
    return;
  }
  const meetingId = parseIntId(req.params.meetingId);
  if (!meetingId) {
    res.status(400).json({ error: 'Invalid meeting ID.' });
    return;
  }
  const meeting = db.prepare('SELECT * FROM meetings WHERE id = ? AND user_id = ?').get(meetingId, req.user!.id);
  if (!meeting) {
    res.status(404).json({ error: 'Meeting not found.' });
    return;
  }

  const reminderMinutes =
    req.body?.reminder_minutes !== undefined && Number.isFinite(Number(req.body.reminder_minutes))
      ? Math.min(Math.max(Math.round(Number(req.body.reminder_minutes)), 0), 40320)
      : Number(req.user!.default_reminder_minutes ?? 30);

  const requestedIds: number[] | null = Array.isArray(req.body?.action_item_ids)
    ? req.body.action_item_ids.map((x: unknown) => Number(x)).filter((n: number) => Number.isSafeInteger(n) && n > 0)
    : null;

  let items = db
    .prepare(
      `SELECT * FROM action_items
       WHERE meeting_id = ? AND status != 'rejected' AND review_status != 'rejected'
       ORDER BY id ASC`
    )
    .all(meetingId);

  if (requestedIds && requestedIds.length > 0) {
    const idSet = new Set(requestedIds);
    items = items.filter((a) => idSet.has(Number(a.id)));
  }

  if (items.length === 0) {
    res.status(400).json({ error: 'No eligible action items to sync.' });
    return;
  }

  const synced: { id: number; event_id: string; event_link: string; start_summary: string }[] = [];
  const errors: { id: number; error: string }[] = [];

  for (const row of items) {
    try {
      const result = await upsertActionItemCalendarEvent(googleToken, {
        taskCode: String(row.task_code),
        title: String(row.title),
        description: String(row.description || ''),
        owner: row.owner ? String(row.owner) : null,
        deadline: row.deadline ? String(row.deadline) : null,
        priority: String(row.priority || 'normal'),
        meetingTitle: String(meeting.title),
        meetingDate: String(meeting.meeting_date),
        evidenceQuote: row.evidence_quote ? String(row.evidence_quote) : null,
        reminderMinutes,
        existingEventId: row.calendar_event_id ? String(row.calendar_event_id) : null,
      });

      db.prepare(
        `UPDATE action_items
         SET calendar_event_id = ?, calendar_event_link = ?, calendar_synced_at = datetime('now'), calendar_reminder_minutes = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(result.id, result.htmlLink, reminderMinutes, Number(row.id));

      synced.push({
        id: Number(row.id),
        event_id: result.id,
        event_link: result.htmlLink,
        start_summary: result.startSummary,
      });
    } catch (err) {
      const status = (err as Error & { status?: number }).status;
      const msg = err instanceof Error ? err.message : 'Calendar sync error.';
      errors.push({ id: Number(row.id), error: msg });
      if (status === 401 || status === 403) {
        res.status(status).json({ error: msg, synced, errors });
        return;
      }
    }
  }

  emitUserEvent(req.user!.id, {
    type: 'calendar:synced',
    meeting_id: meetingId,
    message: `Synced ${synced.length} action item(s) to Google Calendar with ${reminderMinutes} min reminders.`,
  });

  res.json({ synced, errors, reminder_minutes: reminderMinutes });
});

app.delete('/api/calendar/action-item/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const googleToken = getGoogleCalendarToken(req);
  if (!googleToken) {
    res.status(401).json({ error: 'Google Calendar is not connected. Please connect your Google account.' });
    return;
  }
  const id = parseIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid action item ID.' });
    return;
  }
  const row = db
    .prepare(
      `SELECT a.id, a.calendar_event_id FROM action_items a
       JOIN meetings m ON m.id = a.meeting_id
       WHERE a.id = ? AND m.user_id = ?`
    )
    .get(id, req.user!.id);
  if (!row || !row.calendar_event_id) {
    res.status(404).json({ error: 'Synced calendar event not found.' });
    return;
  }
  try {
    await deleteActionItemCalendarEvent(googleToken, String(row.calendar_event_id));
    db.prepare(
      `UPDATE action_items
       SET calendar_event_id = NULL, calendar_event_link = NULL, calendar_synced_at = NULL, updated_at = datetime('now')
       WHERE id = ?`
    ).run(id);
    res.json({ ok: true });
  } catch (err) {
    const status = (err as Error & { status?: number }).status || 502;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to delete calendar event.' });
  }
});

// ============================================================
// EVALUATION DASHBOARD & GROUND TRUTH
// ============================================================

function loadFullDataset(datasetId: number, userId: number) {
  const dataset = db
    .prepare('SELECT * FROM evaluation_datasets WHERE id = ? AND user_id = ?')
    .get(datasetId, userId);
  if (!dataset) return null;

  const annotations = db
    .prepare('SELECT * FROM ground_truth_annotations WHERE dataset_id = ? ORDER BY annotation_type ASC, id ASC')
    .all(datasetId);

  return {
    id: Number(dataset.id),
    name: String(dataset.name),
    description: String(dataset.description || ''),
    transcript_text: String(dataset.transcript_text),
    last_run_at: dataset.last_run_at ? String(dataset.last_run_at) : null,
    last_model_name: dataset.last_model_name ? String(dataset.last_model_name) : null,
    metrics: safeJsonParse(dataset.metrics_json, null),
    comparison: safeJsonParse(dataset.comparison_json, null),
    annotations: annotations.map((a) => ({
      id: Number(a.id),
      dataset_id: Number(a.dataset_id),
      annotation_type: String(a.annotation_type),
      title: String(a.title || ''),
      description: String(a.description),
      owner: a.owner ? String(a.owner) : null,
      deadline: a.deadline ? String(a.deadline) : null,
      classification: String(a.classification || 'explicit'),
    })),
    created_at: String(dataset.created_at),
    updated_at: String(dataset.updated_at),
  };
}

app.get('/api/evaluation/datasets', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const rows = db
    .prepare('SELECT id FROM evaluation_datasets WHERE user_id = ? ORDER BY id DESC')
    .all(req.user!.id);
  const datasets = rows.map((r) => loadFullDataset(Number(r.id), req.user!.id)).filter(Boolean);
  res.json({ datasets });
});

app.post('/api/evaluation/datasets', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
  const transcriptText = typeof req.body?.transcript_text === 'string' ? req.body.transcript_text.trim() : '';
  const annotationsInput = Array.isArray(req.body?.annotations) ? req.body.annotations : [];

  if (name.length < 2) {
    res.status(400).json({ error: 'Dataset name is required.' });
    return;
  }
  if (transcriptText.length < 20) {
    res.status(400).json({ error: 'Transcript text must be at least 20 characters.' });
    return;
  }

  const datasetId = runInTransaction(() => {
    const info = db
      .prepare('INSERT INTO evaluation_datasets (user_id, name, description, transcript_text) VALUES (?, ?, ?, ?)')
      .run(req.user!.id, name, description, transcriptText);
    const id = Number(info.lastInsertRowid);

    const ins = db.prepare(
      `INSERT INTO ground_truth_annotations (dataset_id, annotation_type, title, description, owner, deadline, classification)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    for (const item of annotationsInput) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const type = rec.annotation_type === 'decision' ? 'decision' : 'action_item';
      const desc = String(rec.description || '').trim();
      const title = String(rec.title || '').trim();
      if (!desc && !title) continue;
      ins.run(
        id,
        type,
        title,
        desc || title,
        rec.owner ? String(rec.owner).trim() : null,
        rec.deadline ? String(rec.deadline).trim() : null,
        ['explicit', 'inferred', 'ai_suggestion', 'unresolved'].includes(String(rec.classification))
          ? String(rec.classification)
          : 'explicit'
      );
    }
    return id;
  });

  res.status(201).json({ dataset: loadFullDataset(datasetId, req.user!.id) });
});

app.get('/api/evaluation/datasets/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const id = parseIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid dataset ID.' });
    return;
  }
  const ds = loadFullDataset(id, req.user!.id);
  if (!ds) {
    res.status(404).json({ error: 'Dataset not found.' });
    return;
  }
  res.json({ dataset: ds });
});

app.delete('/api/evaluation/datasets/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const id = parseIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid dataset ID.' });
    return;
  }
  const info = db
    .prepare('DELETE FROM evaluation_datasets WHERE id = ? AND user_id = ?')
    .run(id, req.user!.id);
  if (Number(info.changes) === 0) {
    res.status(404).json({ error: 'Dataset not found.' });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/evaluation/datasets/:id/annotations', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const datasetId = parseIntId(req.params.id);
  if (!datasetId) {
    res.status(400).json({ error: 'Invalid dataset ID.' });
    return;
  }
  const ds = db.prepare('SELECT id FROM evaluation_datasets WHERE id = ? AND user_id = ?').get(datasetId, req.user!.id);
  if (!ds) {
    res.status(404).json({ error: 'Dataset not found.' });
    return;
  }
  const annotationType = req.body?.annotation_type === 'decision' ? 'decision' : 'action_item';
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
  const owner = typeof req.body?.owner === 'string' && req.body.owner.trim() ? req.body.owner.trim() : null;
  const deadline = typeof req.body?.deadline === 'string' && req.body.deadline.trim() ? req.body.deadline.trim() : null;
  if (!description && !title) {
    res.status(400).json({ error: 'Annotation description or title is required.' });
    return;
  }
  db.prepare(
    `INSERT INTO ground_truth_annotations (dataset_id, annotation_type, title, description, owner, deadline, classification)
     VALUES (?, ?, ?, ?, ?, ?, 'explicit')`
  ).run(datasetId, annotationType, title, description || title, owner, deadline);

  res.status(201).json({ dataset: loadFullDataset(datasetId, req.user!.id) });
});

app.patch('/api/evaluation/annotations/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const id = parseIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid annotation ID.' });
    return;
  }
  const row = db
    .prepare(
      `SELECT g.*, e.user_id FROM ground_truth_annotations g
       JOIN evaluation_datasets e ON e.id = g.dataset_id
       WHERE g.id = ? AND e.user_id = ?`
    )
    .get(id, req.user!.id);
  if (!row) {
    res.status(404).json({ error: 'Annotation not found.' });
    return;
  }
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : String(row.title || '');
  const description = typeof req.body?.description === 'string' ? req.body.description.trim() : String(row.description);
  const owner =
    req.body?.owner === null
      ? null
      : typeof req.body?.owner === 'string'
        ? req.body.owner.trim() || null
        : row.owner
          ? String(row.owner)
          : null;
  const deadline =
    req.body?.deadline === null
      ? null
      : typeof req.body?.deadline === 'string'
        ? req.body.deadline.trim() || null
        : row.deadline
          ? String(row.deadline)
          : null;

  db.prepare(
    `UPDATE ground_truth_annotations
     SET title = ?, description = ?, owner = ?, deadline = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).run(title, description, owner, deadline, id);

  res.json({ dataset: loadFullDataset(Number(row.dataset_id), req.user!.id) });
});

app.delete('/api/evaluation/annotations/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const id = parseIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid annotation ID.' });
    return;
  }
  const row = db
    .prepare(
      `SELECT g.id, g.dataset_id FROM ground_truth_annotations g
       JOIN evaluation_datasets e ON e.id = g.dataset_id
       WHERE g.id = ? AND e.user_id = ?`
    )
    .get(id, req.user!.id);
  if (!row) {
    res.status(404).json({ error: 'Annotation not found.' });
    return;
  }
  db.prepare('DELETE FROM ground_truth_annotations WHERE id = ?').run(id);
  res.json({ dataset: loadFullDataset(Number(row.dataset_id), req.user!.id) });
});

app.post('/api/evaluation/datasets/:id/run', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const id = parseIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid dataset ID.' });
    return;
  }
  const userId = req.user!.id;
  const dataset = loadFullDataset(id, userId);
  if (!dataset) {
    res.status(404).json({ error: 'Dataset not found.' });
    return;
  }
  if (dataset.annotations.length === 0) {
    res.status(400).json({ error: 'Add at least one ground-truth decision or action item before running evaluation.' });
    return;
  }

  const jobId = typeof req.body?.job_id === 'string' ? req.body.job_id : `eval-${id}-${Date.now()}`;

  emitUserEvent(userId, {
    type: 'evaluation:started',
    job_id: jobId,
    dataset_id: id,
    progress: 15,
    message: `Preparing evaluation for "${dataset.name}" (${dataset.annotations.length} ground-truth items).`,
  });

  try {
    emitUserEvent(userId, {
      type: 'evaluation:groq_running',
      job_id: jobId,
      dataset_id: id,
      progress: 45,
      message: `Running ${ANALYSIS_MODEL} extraction on evaluation transcript...`,
    });

    const prediction = await analyzeTranscriptWithGroq({
      title: dataset.name,
      meetingDate: new Date().toISOString().slice(0, 10),
      participants: [],
      transcriptText: dataset.transcript_text,
      thinkingLevel: 'medium',
      includeAiSuggestions: false,
    });

    emitUserEvent(userId, {
      type: 'evaluation:scoring',
      job_id: jobId,
      dataset_id: id,
      progress: 82,
      message: 'Comparing predictions against manual annotations and computing TP, FP, FN, Precision, Recall, and F1.',
    });

    const gtItems: GroundTruthItem[] = dataset.annotations.map((a) => ({
      id: a.id,
      annotation_type: a.annotation_type === 'decision' ? 'decision' : 'action_item',
      title: a.title,
      description: a.description,
      owner: a.owner,
      deadline: a.deadline,
      classification: a.classification,
    }));

    const evaluation = evaluatePredictions(gtItems, prediction.decisions, prediction.action_items);

    db.prepare(
      `UPDATE evaluation_datasets
       SET last_run_at = datetime('now'),
           last_model_name = ?,
           metrics_json = ?,
           comparison_json = ?,
           updated_at = datetime('now')
       WHERE id = ? AND user_id = ?`
    ).run(
      ANALYSIS_MODEL,
      JSON.stringify({
        decisions: evaluation.decisions,
        action_items: evaluation.action_items,
        owners: evaluation.owners,
        deadlines: evaluation.deadlines,
        overall: evaluation.overall,
      }),
      JSON.stringify(evaluation.comparisons),
      id,
      userId
    );

    emitUserEvent(userId, {
      type: 'evaluation:completed',
      job_id: jobId,
      dataset_id: id,
      progress: 100,
      message: 'Evaluation complete. Metrics updated from live model comparison.',
    });

    res.json({ dataset: loadFullDataset(id, userId), prediction_summary: { decisions: prediction.decisions.length, action_items: prediction.action_items.length } });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Evaluation failed.';
    emitUserEvent(userId, {
      type: 'evaluation:error',
      job_id: jobId,
      dataset_id: id,
      progress: 0,
      message: msg,
    });
    res.status(502).json({ error: msg });
  }
});

// JSON error fallback for API routes
app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
  if (req.path.startsWith('/api')) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Internal server error.' });
    return;
  }
  next(err);
});

async function start() {
  const httpServer = http.createServer(app);
  initWebSocketServer(httpServer);

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`MeetMind server listening on http://localhost:${PORT} (WebSocket at /ws/analysis)`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
