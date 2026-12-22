import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Download,
  RefreshCw,
  FileText,
  Calendar,
  ExternalLink,
  Check,
  X,
  Edit2,
} from 'lucide-react';
import { apiRequest, downloadAuthenticatedFile, exportMeetingReportPdf } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { LiveStreamPanel } from '../components/LiveStreamPanel';
import { ConfirmModal } from '../components/ConfirmModal';
import {
  actionStatusMeta,
  classificationMeta,
  formatReminderLabel,
  priorityMeta,
  reviewStatusMeta,
} from '../components/ClassificationText';
import type { ActionItem, Decision, FullMeeting, UnresolvedPoint } from '../types';

export function AnalysisResultsPage() {
  const { id } = useParams();
  const { user, calendarConnected, connectGoogleCalendar, streamEvents, clearStreamEvents } = useAuth();

  const [meeting, setMeeting] = useState<FullMeeting | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [regenerating, setRegenerating] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);

  // Edit action item inline modal state
  const [editingAction, setEditingAction] = useState<ActionItem | null>(null);
  const [actionDraft, setActionDraft] = useState({
    title: '',
    description: '',
    owner: '',
    deadline: '',
    priority: 'normal',
    status: 'pending',
  });

  // Calendar sync confirmation modal state
  const [syncTarget, setSyncTarget] = useState<{ mode: 'single'; item: ActionItem } | { mode: 'bulk'; items: ActionItem[] } | null>(null);
  const [syncReminder, setSyncReminder] = useState<number>(user?.default_reminder_minutes ?? 30);
  const [syncDateOverride, setSyncDateOverride] = useState('');
  const [syncingCalendar, setSyncingCalendar] = useState(false);

  const loadMeeting = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{ meeting: FullMeeting }>(`/api/meetings/${id}`);
      setMeeting(data.meeting);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load analysis report.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadMeeting();
  }, [id]);

  const handleRegenerate = async () => {
    if (!meeting) return;
    setError(null);
    setNotice(null);
    const jobId = `regen-${meeting.id}-${Date.now()}`;
    clearStreamEvents();
    setActiveJobId(jobId);
    setRegenerating(true);
    try {
      const data = await apiRequest<{
        meeting: FullMeeting;
        meta: { preservedCount: number; decisionsSaved: number; actionsSaved: number };
      }>(`/api/meetings/${meeting.id}/regenerate`, {
        method: 'POST',
        body: JSON.stringify({ job_id: jobId }),
      });
      setMeeting(data.meeting);
      setNotice(
        `Report regenerated. Preserved ${data.meta.preservedCount} confirmed/edited item(s); added ${data.meta.decisionsSaved} new decision(s) and ${data.meta.actionsSaved} action item(s).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to regenerate analysis.');
    } finally {
      setRegenerating(false);
    }
  };

  const handleDecisionReview = async (decision: Decision, review_status: 'confirmed' | 'rejected') => {
    setError(null);
    try {
      await apiRequest(`/api/decisions/${decision.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ review_status }),
      });
      await loadMeeting();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update decision.');
    }
  };

  const handleActionReview = async (item: ActionItem, review_status: 'confirmed' | 'rejected') => {
    setError(null);
    try {
      await apiRequest(`/api/action-items/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          review_status,
          status: review_status === 'rejected' ? 'rejected' : item.status === 'rejected' ? 'pending' : item.status,
        }),
      });
      await loadMeeting();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update action item.');
    }
  };

  const openEditAction = (item: ActionItem) => {
    setEditingAction(item);
    setActionDraft({
      title: item.title,
      description: item.description,
      owner: item.owner || '',
      deadline: item.deadline || '',
      priority: item.priority,
      status: item.status,
    });
  };

  const handleSaveActionEdit = async () => {
    if (!editingAction) return;
    setError(null);
    try {
      await apiRequest(`/api/action-items/${editingAction.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: actionDraft.title,
          description: actionDraft.description,
          owner: actionDraft.owner.trim() || null,
          deadline: actionDraft.deadline.trim() || null,
          priority: actionDraft.priority,
          status: actionDraft.status,
        }),
      });
      setEditingAction(null);
      await loadMeeting();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save action item edits.');
    }
  };

  const handleToggleUnresolved = async (u: UnresolvedPoint) => {
    setError(null);
    try {
      await apiRequest(`/api/unresolved/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_resolved: !u.is_resolved }),
      });
      await loadMeeting();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update unresolved point.');
    }
  };

  const openCalendarSync = async (target: { mode: 'single'; item: ActionItem } | { mode: 'bulk'; items: ActionItem[] }) => {
    setError(null);
    if (!calendarConnected) {
      try {
        await connectGoogleCalendar();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Please connect Google Calendar first.');
        return;
      }
    }
    setSyncReminder(
      target.mode === 'single'
        ? target.item.calendar_reminder_minutes ?? user?.default_reminder_minutes ?? 30
        : user?.default_reminder_minutes ?? 30
    );
    setSyncDateOverride('');
    setSyncTarget(target);
  };

  const handleConfirmCalendarSync = async () => {
    if (!syncTarget || !meeting) return;
    setSyncingCalendar(true);
    setError(null);
    setNotice(null);
    try {
      if (syncTarget.mode === 'single') {
        const res = await apiRequest<{ event_link: string; start_summary: string }>(
          `/api/calendar/push-action-item/${syncTarget.item.id}`,
          {
            method: 'POST',
            includeCalendarToken: true,
            body: JSON.stringify({
              reminder_minutes: syncReminder,
              date_override: syncDateOverride || null,
            }),
          }
        );
        setNotice(`Added "${syncTarget.item.title}" to Google Calendar (${res.start_summary}, ${formatReminderLabel(syncReminder)}).`);
      } else {
        const res = await apiRequest<{ synced: { id: number }[]; errors: { id: number; error: string }[] }>(
          `/api/calendar/push-meeting-actions/${meeting.id}`,
          {
            method: 'POST',
            includeCalendarToken: true,
            body: JSON.stringify({
              reminder_minutes: syncReminder,
              action_item_ids: syncTarget.items.map((a) => a.id),
            }),
          }
        );
        setNotice(
          `Synced ${res.synced.length} action item(s) to Google Calendar with ${formatReminderLabel(syncReminder)} reminders.${res.errors.length > 0 ? ` ${res.errors.length} failed.` : ''}`
        );
      }
      setSyncTarget(null);
      await loadMeeting();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Calendar sync failed.');
    } finally {
      setSyncingCalendar(false);
    }
  };

  const jobEvents = activeJobId ? streamEvents.filter((e) => e.job_id === activeJobId) : [];

  if (loading) {
    return <div className="h-96 animate-pulse rounded-xl border border-slate-200 bg-white" />;
  }

  if (error && !meeting) {
    return (
      <div className="rounded-xl border border-red-200 bg-white p-6">
        <p className="text-sm text-red-700">{error}</p>
        <Link to="/history" className="mt-3 inline-block text-xs font-medium text-indigo-800 hover:underline">
          Back to Meeting History
        </Link>
      </div>
    );
  }

  if (!meeting) return null;

  if (!meeting.report) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
        <h1 className="font-display text-xl font-semibold text-slate-900">{meeting.title}</h1>
        <p className="mt-2 text-sm text-slate-600">
          This meeting draft has not been analyzed yet.
        </p>
        <div className="mt-6 flex justify-center gap-3">
          <Link to={`/meetings/${meeting.id}/transcript`} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
            Open Transcript
          </Link>
          <button
            type="button"
            onClick={() => void handleRegenerate()}
            disabled={regenerating}
            className="rounded-lg bg-indigo-800 px-5 py-2 text-sm font-medium text-white hover:bg-indigo-900 disabled:opacity-60"
          >
            {regenerating ? 'Analyzing...' : 'Run Groq Analysis'}
          </button>
        </div>
        <div className="mx-auto mt-6 max-w-xl text-left">
          <LiveStreamPanel events={jobEvents} active={regenerating} />
        </div>
      </div>
    );
  }

  const explicitDecisions = meeting.decisions.filter((d) => d.classification === 'explicit');
  const inferredAndSuggested = meeting.decisions.filter((d) => d.classification === 'inferred' || d.classification === 'ai_suggestion');
  const activeActions = meeting.action_items.filter((a) => a.review_status !== 'rejected' && a.status !== 'rejected');
  const missingOwnerOrDeadline = activeActions.filter((a) => !a.owner || !a.deadline);

  return (
    <div className="space-y-6">
      {/* Header & Actions */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
            {meeting.title}
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            {meeting.meeting_date} · Version {meeting.report.version} · Model {meeting.report.model_name}
            {meeting.participants.length > 0 ? ` · ${meeting.participants.join(', ')}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={`/meetings/${meeting.id}/transcript`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <FileText className="h-3.5 w-3.5" /> Transcript
          </Link>
          <button
            type="button"
            onClick={() => void handleRegenerate()}
            disabled={regenerating}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${regenerating ? 'animate-spin' : ''}`} />
            Regenerate
          </button>
          <button
            type="button"
            onClick={() => exportMeetingReportPdf(meeting)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" /> PDF
          </button>
          <button
            type="button"
            onClick={() => void downloadAuthenticatedFile(`/api/meetings/${meeting.id}/export?format=csv`, `meeting-${meeting.id}.csv`)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            CSV
          </button>
          <button
            type="button"
            onClick={() => void downloadAuthenticatedFile(`/api/meetings/${meeting.id}/export?format=json`, `meeting-${meeting.id}.json`)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            JSON
          </button>
        </div>
      </div>

      <LiveStreamPanel events={jobEvents} active={regenerating} title="Live Regeneration Status" />

      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">
          {error}
        </div>
      )}

      {/* Executive Summary & Topics */}
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <h2 className="text-sm font-semibold text-slate-900">Executive Summary</h2>
        <p className="mt-2 max-w-[75ch] text-sm leading-relaxed text-slate-700">
          {meeting.report.summary}
        </p>
        {meeting.report.topics.length > 0 && (
          <div className="mt-5 border-t border-slate-100 pt-4">
            <h3 className="text-xs font-medium text-slate-500">Key Discussion Topics</h3>
            <p className="mt-1.5 text-sm text-slate-700">
              {meeting.report.topics.join(' · ')}
            </p>
          </div>
        )}
      </section>

      {/* Explicitly Confirmed Decisions */}
      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-6 py-4">
          <h2 className="text-sm font-semibold text-slate-900">
            Explicit Decisions ({explicitDecisions.length})
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Commitments directly confirmed by meeting participants. Review and confirm to lock against future regeneration.
          </p>
        </div>
        <div className="divide-y divide-slate-100">
          {explicitDecisions.length === 0 ? (
            <p className="px-6 py-6 text-sm text-slate-500">No explicit decisions were confirmed in this transcript.</p>
          ) : (
            explicitDecisions.map((d) => {
              const review = reviewStatusMeta(d.review_status);
              return (
                <div key={d.id} className="px-6 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-medium text-emerald-700">Explicit decision</span>
                        <span className="text-slate-300">·</span>
                        <span className={`font-medium ${review.colorClass}`}>{review.label}</span>
                        <span className="text-slate-300">·</span>
                        <span className="font-mono tabular-nums text-slate-500">
                          {Math.round(d.confidence * 100)}% confidence
                        </span>
                      </div>
                      <p className="mt-1.5 text-sm font-medium text-slate-900">{d.description}</p>
                      {d.evidence_quote && (
                        <p className="mt-2 text-xs text-slate-600">
                          &ldquo;{d.evidence_quote}&rdquo;
                          <span className="ml-2 font-mono text-[11px] text-slate-400">
                            {d.speaker || ''}{d.timestamp_label ? ` · ${d.timestamp_label}` : ''}{d.evidence_line ? ` · L${d.evidence_line}` : ''}
                          </span>
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {d.evidence_line && (
                        <Link
                          to={`/meetings/${meeting.id}/transcript?line=${d.evidence_line}`}
                          className="rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Line {d.evidence_line}
                        </Link>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleDecisionReview(d, 'confirmed')}
                        className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
                      >
                        <Check className="h-3.5 w-3.5" /> Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDecisionReview(d, 'rejected')}
                        className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                      >
                        <X className="h-3.5 w-3.5" /> Reject
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Inferred Interpretations & AI Suggestions */}
      {inferredAndSuggested.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-6 py-4">
            <h2 className="text-sm font-semibold text-slate-900">
              Inferred Interpretations &amp; AI Suggestions ({inferredAndSuggested.length})
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Kept strictly separate from explicit decisions. These were not explicitly approved in the transcript.
            </p>
          </div>
          <div className="divide-y divide-slate-100">
            {inferredAndSuggested.map((d) => {
              const cls = classificationMeta(d.classification);
              const review = reviewStatusMeta(d.review_status);
              return (
                <div key={d.id} className="px-6 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className={`font-medium ${cls.colorClass}`}>{cls.label}</span>
                        <span className="text-slate-300">·</span>
                        <span className={review.colorClass}>{review.label}</span>
                        <span className="text-slate-300">·</span>
                        <span className="font-mono tabular-nums text-slate-500">
                          {Math.round(d.confidence * 100)}% confidence
                        </span>
                      </div>
                      <p className="mt-1.5 text-sm text-slate-900">{d.description}</p>
                      {d.evidence_quote && (
                        <p className="mt-1.5 text-xs text-slate-600">&ldquo;{d.evidence_quote}&rdquo;</p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {d.evidence_line && (
                        <Link
                          to={`/meetings/${meeting.id}/transcript?line=${d.evidence_line}`}
                          className="rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Line {d.evidence_line}
                        </Link>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleDecisionReview(d, 'confirmed')}
                        className="rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDecisionReview(d, 'rejected')}
                        className="rounded-md border border-red-200 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Action Items Table */}
      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Action Items ({meeting.action_items.length})
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {missingOwnerOrDeadline.length > 0
                ? `${missingOwnerOrDeadline.length} active task(s) are missing an owner or deadline.`
                : 'Every active task has an owner and deadline assigned.'}
            </p>
          </div>
          {activeActions.length > 0 && (
            <button
              type="button"
              onClick={() => void openCalendarSync({ mode: 'bulk', items: activeActions })}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-800 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-900"
            >
              <Calendar className="h-3.5 w-3.5" />
              Push All to Google Calendar
            </button>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                <th className="px-6 py-3">Task ID</th>
                <th className="px-4 py-3">Action Item &amp; Evidence</th>
                <th className="px-4 py-3">Owner</th>
                <th className="px-4 py-3">Deadline</th>
                <th className="px-4 py-3">Priority / Status</th>
                <th className="px-4 py-3">Calendar</th>
                <th className="px-6 py-3 text-right">Review</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {meeting.action_items.map((a) => {
                const st = actionStatusMeta(a.status);
                const pr = priorityMeta(a.priority);
                const rev = reviewStatusMeta(a.review_status);
                return (
                  <tr key={a.id} className="align-top hover:bg-slate-50">
                    <td className="px-6 py-3.5 font-mono text-xs tabular-nums text-slate-500 whitespace-nowrap">
                      {a.task_code}
                    </td>
                    <td className="px-4 py-3.5 max-w-sm">
                      <p className="font-medium text-slate-900">{a.title}</p>
                      <p className="mt-0.5 text-xs text-slate-600">{a.description}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                        <span className="font-mono tabular-nums">{Math.round(a.confidence * 100)}% conf</span>
                        <span>·</span>
                        <span className={rev.colorClass}>{rev.label}</span>
                        {a.evidence_line && (
                          <>
                            <span>·</span>
                            <Link to={`/meetings/${meeting.id}/transcript?line=${a.evidence_line}`} className="font-medium text-indigo-800 hover:underline">
                              Jump to L{a.evidence_line}
                            </Link>
                          </>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-xs whitespace-nowrap">
                      <span className={a.owner ? 'font-medium text-slate-800' : 'font-medium text-red-700'}>
                        {a.owner || 'Unassigned'}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs tabular-nums whitespace-nowrap">
                      <span className={a.deadline ? 'text-slate-800' : 'font-sans font-medium text-red-700'}>
                        {a.deadline || 'Not specified'}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-xs whitespace-nowrap">
                      <div className={pr.colorClass}>{pr.label}</div>
                      <div className={`mt-0.5 font-medium ${st.colorClass}`}>{st.label}</div>
                    </td>
                    <td className="px-4 py-3.5 text-xs whitespace-nowrap">
                      {a.calendar_event_link ? (
                        <div className="space-y-1">
                          <a
                            href={a.calendar_event_link}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline"
                          >
                            Synced <ExternalLink className="h-3 w-3" />
                          </a>
                          <div className="text-[11px] text-slate-500">
                            {formatReminderLabel(a.calendar_reminder_minutes)}
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void openCalendarSync({ mode: 'single', item: a })}
                          className="font-medium text-indigo-800 hover:underline"
                        >
                          Add to Calendar
                        </button>
                      )}
                    </td>
                    <td className="px-6 py-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditAction(a)}
                          className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                          title="Edit action item"
                          aria-label="Edit action item"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleActionReview(a, 'confirmed')}
                          className="rounded-md p-1.5 text-emerald-700 hover:bg-emerald-50"
                          title="Confirm action item"
                          aria-label="Confirm action item"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleActionReview(a, 'rejected')}
                          className="rounded-md p-1.5 text-red-700 hover:bg-red-50"
                          title="Reject action item"
                          aria-label="Reject action item"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Unresolved Points, Risks, Follow-up Questions */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-6 py-4">
            <h2 className="text-sm font-semibold text-slate-900">
              Unresolved Discussion Points ({meeting.unresolved_points.length})
            </h2>
          </div>
          <div className="divide-y divide-slate-100">
            {meeting.unresolved_points.length === 0 ? (
              <p className="px-6 py-6 text-sm text-slate-500">No unresolved points flagged.</p>
            ) : (
              meeting.unresolved_points.map((u) => (
                <div key={u.id} className="px-6 py-4">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p className="text-sm font-medium text-slate-900">{u.description}</p>
                      {u.context && <p className="mt-1 text-xs text-slate-600">{u.context}</p>}
                      {u.evidence_line && (
                        <Link
                          to={`/meetings/${meeting.id}/transcript?line=${u.evidence_line}`}
                          className="mt-1.5 inline-block text-xs font-medium text-indigo-800 hover:underline"
                        >
                          View in transcript (L{u.evidence_line})
                        </Link>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleToggleUnresolved(u)}
                      className={`shrink-0 rounded-md border px-2.5 py-1 text-xs font-medium ${
                        u.is_resolved
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {u.is_resolved ? 'Resolved' : 'Mark Resolved'}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="text-sm font-semibold text-slate-900">Risks &amp; Blockers</h2>
            {meeting.report.risks.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">No explicit risks or blockers detected.</p>
            ) : (
              <ul className="mt-3 space-y-2 text-sm text-slate-700">
                {meeting.report.risks.map((r, i) => (
                  <li key={i} className="leading-relaxed">• {r}</li>
                ))}
              </ul>
            )}
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="text-sm font-semibold text-slate-900">Questions Requiring Follow-Up</h2>
            {meeting.report.follow_up_questions.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">No open follow-up questions recorded.</p>
            ) : (
              <ul className="mt-3 space-y-2 text-sm text-slate-700">
                {meeting.report.follow_up_questions.map((q, i) => (
                  <li key={i} className="leading-relaxed">• {q}</li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>

      {/* Edit Action Item Modal */}
      <ConfirmModal
        open={Boolean(editingAction)}
        title="Edit Action Item"
        description="User edits are persisted and preserved if you regenerate the AI analysis later."
        confirmLabel="Save Changes"
        onConfirm={() => void handleSaveActionEdit()}
        onCancel={() => setEditingAction(null)}
      >
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700">Title</label>
            <input
              type="text"
              value={actionDraft.title}
              onChange={(e) => setActionDraft((d) => ({ ...d, title: e.target.value }))}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">Description</label>
            <textarea
              rows={3}
              value={actionDraft.description}
              onChange={(e) => setActionDraft((d) => ({ ...d, description: e.target.value }))}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700">Owner (leave blank if unassigned)</label>
              <input
                type="text"
                value={actionDraft.owner}
                onChange={(e) => setActionDraft((d) => ({ ...d, owner: e.target.value }))}
                placeholder="Unassigned"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Deadline</label>
              <input
                type="text"
                value={actionDraft.deadline}
                onChange={(e) => setActionDraft((d) => ({ ...d, deadline: e.target.value }))}
                placeholder="YYYY-MM-DD or text"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700">Priority</label>
              <select
                value={actionDraft.priority}
                onChange={(e) => setActionDraft((d) => ({ ...d, priority: e.target.value }))}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="high">High</option>
                <option value="normal">Normal</option>
                <option value="low">Low</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Status</label>
              <select
                value={actionDraft.status}
                onChange={(e) => setActionDraft((d) => ({ ...d, status: e.target.value }))}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="pending">Pending</option>
                <option value="in_progress">In Progress</option>
                <option value="completed">Completed</option>
                <option value="rejected">Rejected</option>
              </select>
            </div>
          </div>
        </div>
      </ConfirmModal>

      {/* Google Calendar Push Confirmation Modal */}
      <ConfirmModal
        open={Boolean(syncTarget)}
        title={
          syncTarget?.mode === 'bulk'
            ? `Create or Update ${syncTarget.items.length} Calendar Event(s)?`
            : syncTarget?.item.calendar_event_id
              ? 'Update Google Calendar Event?'
              : 'Add Action Item to Google Calendar?'
        }
        description="MeetMind will create or update these events on your primary Google Calendar with reminders."
        confirmLabel={syncTarget?.mode === 'bulk' ? `Sync ${syncTarget.items.length} Event(s)` : 'Save to Google Calendar'}
        busy={syncingCalendar}
        onConfirm={() => void handleConfirmCalendarSync()}
        onCancel={() => setSyncTarget(null)}
      >
        <div className="space-y-4">
          {syncTarget?.mode === 'single' ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
              <p className="font-semibold text-slate-900">[Action Item] {syncTarget.item.title}</p>
              <p className="mt-1 text-slate-600">
                Owner: {syncTarget.item.owner || 'Unassigned'} · Deadline: {syncTarget.item.deadline || 'Not specified (defaults to day after meeting at 09:00 UTC)'}
              </p>
            </div>
          ) : syncTarget ? (
            <ul className="max-h-40 space-y-1.5 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
              {syncTarget.items.map((item) => (
                <li key={item.id} className="flex justify-between gap-3">
                  <span className="truncate font-medium text-slate-800">{item.title}</span>
                  <span className="shrink-0 font-mono text-slate-500">{item.deadline || 'No date'}</span>
                </li>
              ))}
            </ul>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700">Reminder</label>
              <select
                value={syncReminder}
                onChange={(e) => setSyncReminder(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value={0}>At deadline time</option>
                <option value={15}>15 minutes before</option>
                <option value={30}>30 minutes before</option>
                <option value={60}>1 hour before</option>
                <option value={180}>3 hours before</option>
                <option value={1440}>1 day before</option>
              </select>
            </div>
            {syncTarget?.mode === 'single' && (
              <div>
                <label className="block text-xs font-medium text-slate-700">Override date (optional)</label>
                <input
                  type="date"
                  value={syncDateOverride}
                  onChange={(e) => setSyncDateOverride(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                />
              </div>
            )}
          </div>
        </div>
      </ConfirmModal>
    </div>
  );
}
