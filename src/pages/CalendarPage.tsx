import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Calendar, RefreshCw, ExternalLink, Trash2 } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { GoogleSignInButton } from '../components/GoogleSignInButton';
import { ConfirmModal } from '../components/ConfirmModal';
import { formatReminderLabel } from '../components/ClassificationText';
import type { ActionItem, CalendarMeetingEvent } from '../types';

export function CalendarPage() {
  const navigate = useNavigate();
  const { user, calendarConnected, calendarEmail, connectGoogleCalendar, disconnectGoogleCalendar } = useAuth();

  const [events, setEvents] = useState<CalendarMeetingEvent[]>([]);
  const [actionItems, setActionItems] = useState<ActionItem[]>([]);
  const [loadingEvents, setLoadingEvents] = useState(false);
  const [loadingActions, setLoadingActions] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [daysAhead, setDaysAhead] = useState(30);

  const [pushItem, setPushItem] = useState<ActionItem | null>(null);
  const [pushReminder, setPushReminder] = useState<number>(user?.default_reminder_minutes ?? 30);
  const [removeItem, setRemoveItem] = useState<ActionItem | null>(null);
  const [mutating, setMutating] = useState(false);

  const loadActions = async () => {
    setLoadingActions(true);
    try {
      const data = await apiRequest<{ action_items: ActionItem[] }>('/api/action-items');
      setActionItems(data.action_items.filter((a) => a.status !== 'rejected' && a.review_status !== 'rejected'));
    } catch {
      // ignore here; shown below if needed
    } finally {
      setLoadingActions(false);
    }
  };

  const loadCalendarEvents = async () => {
    if (!calendarConnected) return;
    setLoadingEvents(true);
    setError(null);
    try {
      const data = await apiRequest<{ events: CalendarMeetingEvent[] }>(
        `/api/calendar/events?days=${daysAhead}`,
        { includeCalendarToken: true }
      );
      setEvents(data.events);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch upcoming Google Calendar events.');
    } finally {
      setLoadingEvents(false);
    }
  };

  useEffect(() => {
    void loadActions();
  }, []);

  useEffect(() => {
    if (calendarConnected) {
      void loadCalendarEvents();
    } else {
      setEvents([]);
    }
  }, [calendarConnected, daysAhead]);

  const handleConnect = async () => {
    setError(null);
    try {
      await connectGoogleCalendar();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not connect Google Calendar.');
    }
  };

  const handleStartAnalysisFromEvent = (ev: CalendarMeetingEvent) => {
    const participants = ev.attendees
      .map((a) => a.displayName || a.email)
      .filter(Boolean)
      .join(', ');
    navigate('/meetings/new', {
      state: {
        title: ev.summary,
        meeting_date: ev.start ? ev.start.slice(0, 10) : new Date().toISOString().slice(0, 10),
        participants,
        calendar_event_id: ev.id,
        calendar_event_link: ev.html_link,
      },
    });
  };

  const handleConfirmPush = async () => {
    if (!pushItem) return;
    setMutating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ start_summary: string }>(
        `/api/calendar/push-action-item/${pushItem.id}`,
        {
          method: 'POST',
          includeCalendarToken: true,
          body: JSON.stringify({ reminder_minutes: pushReminder }),
        }
      );
      setNotice(`Synced "${pushItem.title}" to Google Calendar (${res.start_summary}, ${formatReminderLabel(pushReminder)}).`);
      setPushItem(null);
      await loadActions();
      await loadCalendarEvents();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to push event to Google Calendar.');
    } finally {
      setMutating(false);
    }
  };

  const handleConfirmRemove = async () => {
    if (!removeItem) return;
    setMutating(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/api/calendar/action-item/${removeItem.id}`, {
        method: 'DELETE',
        includeCalendarToken: true,
      });
      setNotice(`Removed "${removeItem.title}" from Google Calendar.`);
      setRemoveItem(null);
      await loadActions();
      await loadCalendarEvents();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove Google Calendar event.');
    } finally {
      setMutating(false);
    }
  };

  const formatEventTime = (ev: CalendarMeetingEvent) => {
    if (!ev.start) return 'Unspecified';
    if (ev.is_all_day) return `${ev.start} (All day)`;
    const d = new Date(ev.start);
    if (Number.isNaN(d.getTime())) return ev.start;
    return d.toLocaleString([], {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
            Google Calendar Sync
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Fetch upcoming meetings to prepare analyses and push extracted action-item deadlines as calendar events with reminders.
          </p>
        </div>

        {calendarConnected && (
          <div className="flex items-center gap-2.5">
            <select
              value={daysAhead}
              onChange={(e) => setDaysAhead(Number(e.target.value))}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700"
            >
              <option value={7}>Next 7 days</option>
              <option value={30}>Next 30 days</option>
              <option value={90}>Next 90 days</option>
            </select>
            <button
              type="button"
              onClick={() => void loadCalendarEvents()}
              disabled={loadingEvents}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingEvents ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={disconnectGoogleCalendar}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              Disconnect
            </button>
          </div>
        )}
      </div>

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

      {!calendarConnected ? (
        <section className="rounded-xl border border-slate-200 bg-white px-6 py-14 text-center">
          <Calendar className="mx-auto h-8 w-8 text-indigo-800" />
          <h2 className="mt-4 font-display text-lg font-semibold text-slate-900">
            Connect Google Calendar
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-600">
            Link your Google account to view upcoming meetings from your primary calendar and push approved action-item deadlines as events with popup and email reminders.
          </p>
          <div className="mt-6 flex justify-center">
            <GoogleSignInButton onClick={handleConnect} label="Connect Google Calendar" />
          </div>
        </section>
      ) : (
        <>
          <p className="text-xs text-slate-500">
            Connected to <span className="font-medium text-slate-800">{calendarEmail || 'your Google Calendar'}</span>
          </p>

          {/* Upcoming Meetings */}
          <section className="rounded-xl border border-slate-200 bg-white">
            <div className="border-b border-slate-200 px-6 py-4">
              <h2 className="text-sm font-semibold text-slate-900">
                Upcoming Meetings ({events.length})
              </h2>
            </div>

            {loadingEvents ? (
              <div className="space-y-3 p-6">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="h-14 animate-pulse rounded-lg bg-slate-100" />
                ))}
              </div>
            ) : events.length === 0 ? (
              <p className="px-6 py-10 text-center text-sm text-slate-500">
                No upcoming meetings found in the next {daysAhead} days.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {events.map((ev) => (
                  <div key={ev.id} className="flex flex-wrap items-center justify-between gap-4 px-6 py-4 hover:bg-slate-50">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-slate-900">{ev.summary}</p>
                      <p className="mt-0.5 font-mono text-xs text-slate-500">
                        {formatEventTime(ev)}
                        {ev.attendees.length > 0 ? ` · ${ev.attendees.length} attendee(s)` : ''}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      {ev.html_link && (
                        <a
                          href={ev.html_link}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900"
                        >
                          Open <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => handleStartAnalysisFromEvent(ev)}
                        className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                      >
                        Prepare Analysis
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Action Item Calendar Sync Queue */}
          <section className="rounded-xl border border-slate-200 bg-white">
            <div className="border-b border-slate-200 px-6 py-4">
              <h2 className="text-sm font-semibold text-slate-900">
                Action Items &amp; Deadline Sync
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Push extracted deadlines to your calendar with configurable reminders, or remove previously synced events.
              </p>
            </div>
            {loadingActions ? (
              <div className="p-6"><div className="h-24 animate-pulse rounded-lg bg-slate-100" /></div>
            ) : actionItems.length === 0 ? (
              <p className="px-6 py-10 text-center text-sm text-slate-500">
                No active action items yet. <Link to="/meetings/new" className="text-indigo-800 hover:underline">Analyze a meeting</Link> to extract tasks and deadlines.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                      <th className="px-6 py-3">Task</th>
                      <th className="px-4 py-3">Owner</th>
                      <th className="px-4 py-3">Deadline</th>
                      <th className="px-4 py-3">Calendar Status</th>
                      <th className="px-6 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {actionItems.map((item) => (
                      <tr key={item.id} className="hover:bg-slate-50">
                        <td className="px-6 py-3">
                          <p className="font-medium text-slate-900">{item.title}</p>
                          <p className="text-xs text-slate-500">{item.meeting_title}</p>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-700">{item.owner || 'Unassigned'}</td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-700">{item.deadline || 'Not specified'}</td>
                        <td className="px-4 py-3 text-xs">
                          {item.calendar_event_link ? (
                            <a
                              href={item.calendar_event_link}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline"
                            >
                              Synced ({formatReminderLabel(item.calendar_reminder_minutes)})
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          ) : (
                            <span className="text-slate-500">Not synced</span>
                          )}
                        </td>
                        <td className="px-6 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setPushReminder(item.calendar_reminder_minutes ?? user?.default_reminder_minutes ?? 30);
                                setPushItem(item);
                              }}
                              className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-indigo-800 hover:bg-slate-50"
                            >
                              {item.calendar_event_id ? 'Update Event' : 'Push to Calendar'}
                            </button>
                            {item.calendar_event_id && (
                              <button
                                type="button"
                                onClick={() => setRemoveItem(item)}
                                className="rounded-md p-1.5 text-red-700 hover:bg-red-50"
                                aria-label="Remove event from Google Calendar"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      <ConfirmModal
        open={Boolean(pushItem)}
        title={pushItem?.calendar_event_id ? 'Update Calendar Event?' : 'Create Calendar Event?'}
        description="MeetMind will add or update this action-item deadline on your primary Google Calendar."
        confirmLabel={pushItem?.calendar_event_id ? 'Update Event' : 'Create Event'}
        busy={mutating}
        onConfirm={() => void handleConfirmPush()}
        onCancel={() => setPushItem(null)}
      >
        {pushItem && (
          <div className="space-y-3">
            <p className="text-xs text-slate-700">
              <span className="font-semibold">[Action Item] {pushItem.title}</span> — Deadline: {pushItem.deadline || 'Not specified'}
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-700">Reminder offset</label>
              <select
                value={pushReminder}
                onChange={(e) => setPushReminder(Number(e.target.value))}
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
          </div>
        )}
      </ConfirmModal>

      <ConfirmModal
        open={Boolean(removeItem)}
        title="Remove Event from Google Calendar?"
        description="This permanently deletes the synced calendar event from your primary Google Calendar. The task remains in MeetMind."
        confirmLabel="Remove Event"
        tone="danger"
        busy={mutating}
        onConfirm={() => void handleConfirmRemove()}
        onCancel={() => setRemoveItem(null)}
      />
    </div>
  );
}
