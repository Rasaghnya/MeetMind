export interface User {
  id: number;
  full_name: string;
  email: string;
  default_thinking_level: 'low' | 'medium' | 'high';
  include_ai_suggestions: boolean;
  default_reminder_minutes: number;
  created_at: string;
}

export type Classification = 'explicit' | 'inferred' | 'ai_suggestion' | 'unresolved';
export type ReviewStatus = 'pending' | 'confirmed' | 'rejected';
export type ActionStatus = 'pending' | 'in_progress' | 'completed' | 'rejected';
export type Priority = 'high' | 'normal' | 'low';

export interface ParsedLine {
  line_number: number;
  speaker: string | null;
  timestamp: string | null;
  text: string;
  raw: string;
}

export interface Decision {
  id: number;
  meeting_id: number;
  meeting_title?: string;
  meeting_date?: string;
  description: string;
  classification: Classification;
  confidence: number;
  speaker: string | null;
  timestamp_label: string | null;
  evidence_quote: string | null;
  evidence_line: number | null;
  review_status: ReviewStatus;
  user_modified: boolean;
  created_at: string;
  updated_at: string;
}

export interface ActionItem {
  id: number;
  task_code: string;
  meeting_id: number;
  meeting_title?: string;
  meeting_date?: string;
  title: string;
  description: string;
  owner: string | null;
  deadline: string | null;
  priority: Priority;
  status: ActionStatus;
  classification: Classification;
  confidence: number;
  speaker: string | null;
  timestamp_label: string | null;
  evidence_quote: string | null;
  evidence_line: number | null;
  review_status: ReviewStatus;
  user_modified: boolean;
  calendar_event_id: string | null;
  calendar_event_link: string | null;
  calendar_synced_at: string | null;
  calendar_reminder_minutes: number;
  created_at: string;
  updated_at: string;
}

export interface UnresolvedPoint {
  id: number;
  meeting_id: number;
  meeting_title?: string;
  meeting_date?: string;
  description: string;
  context: string;
  classification: Classification;
  confidence: number;
  speaker: string | null;
  timestamp_label: string | null;
  evidence_quote: string | null;
  evidence_line: number | null;
  is_resolved: boolean;
  resolution_note: string;
  user_modified: boolean;
  created_at: string;
  updated_at: string;
}

export interface AnalysisReport {
  id: number;
  version: number;
  summary: string;
  topics: string[];
  risks: string[];
  follow_up_questions: string[];
  model_name: string;
  created_at: string;
}

export interface MeetingSummary {
  id: number;
  title: string;
  meeting_date: string;
  participants: string[];
  source_type: string;
  original_filename: string | null;
  status: 'draft' | 'processing' | 'analyzed' | 'error';
  calendar_event_id: string | null;
  calendar_event_link: string | null;
  decisions_count: number;
  action_items_count: number;
  unresolved_count: number;
  line_count: number;
  summary: string | null;
  created_at: string;
  updated_at: string;
}

export interface FullMeeting {
  id: number;
  title: string;
  meeting_date: string;
  participants: string[];
  source_type: string;
  original_filename: string | null;
  status: 'draft' | 'processing' | 'analyzed' | 'error';
  last_error: string | null;
  calendar_event_id: string | null;
  calendar_event_link: string | null;
  created_at: string;
  updated_at: string;
  transcript: {
    raw_text: string;
    parsed_lines: ParsedLine[];
    line_count: number;
    has_speakers: boolean;
    has_timestamps: boolean;
    updated_at: string;
  } | null;
  report: AnalysisReport | null;
  decisions: Decision[];
  action_items: ActionItem[];
  unresolved_points: UnresolvedPoint[];
}

export interface DashboardStats {
  total_meetings: number;
  analyzed_meetings: number;
  total_tasks: number;
  pending_tasks: number;
  completed_tasks: number;
  synced_calendar_tasks: number;
  decisions_identified: number;
  decisions_explicit: number;
  decisions_inferred: number;
  decisions_suggestions: number;
  unresolved_points: number;
  missing_owners: number;
  missing_deadlines: number;
  recent_meetings: {
    id: number;
    title: string;
    meeting_date: string;
    status: string;
    source_type: string;
    decisions_count: number;
    action_items_count: number;
    unresolved_count: number;
    summary: string | null;
    updated_at: string;
  }[];
}

export interface CalendarMeetingEvent {
  id: string;
  summary: string;
  description: string;
  start: string;
  end: string;
  is_all_day: boolean;
  html_link: string;
  location: string | null;
  attendees: { email: string; displayName: string | null; responseStatus: string | null }[];
  meeting_link: string | null;
}

export interface CategoryMetrics {
  tp: number;
  fp: number;
  fn: number;
  precision: number | null;
  recall: number | null;
  f1: number | null;
  ground_truth_count: number;
  predicted_count: number;
}

export interface ComparisonEntry {
  status: 'tp' | 'fp' | 'fn';
  category: 'decision' | 'action_item';
  expected_text: string | null;
  predicted_text: string | null;
  expected_owner: string | null;
  predicted_owner: string | null;
  owner_match: boolean | null;
  expected_deadline: string | null;
  predicted_deadline: string | null;
  deadline_match: boolean | null;
  similarity: number;
}

export interface EvaluationDataset {
  id: number;
  name: string;
  description: string;
  transcript_text: string;
  last_run_at: string | null;
  last_model_name: string | null;
  metrics: {
    decisions: CategoryMetrics;
    action_items: CategoryMetrics;
    owners: CategoryMetrics;
    deadlines: CategoryMetrics;
    overall: CategoryMetrics;
  } | null;
  comparison: ComparisonEntry[] | null;
  annotations: {
    id: number;
    dataset_id: number;
    annotation_type: 'decision' | 'action_item';
    title: string;
    description: string;
    owner: string | null;
    deadline: string | null;
    classification: string;
  }[];
  created_at: string;
  updated_at: string;
}

export interface StreamEvent {
  type: string;
  job_id?: string;
  meeting_id?: number;
  dataset_id?: number;
  message?: string;
  progress?: number;
  meta?: Record<string, unknown>;
  timestamp: string;
}
