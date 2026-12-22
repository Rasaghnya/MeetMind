import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, Calendar, Edit2, ExternalLink } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { ConfirmModal } from '../components/ConfirmModal';
import { actionStatusMeta, formatReminderLabel, priorityMeta } from '../components/ClassificationText';
import type { ActionItem } from '../types';

type FilterKey = 'all' | 'pending' | 'missing_owner' | 'missing_deadline' | 'completed' | 'synced';

export function ActionItemsPage() {
  const { user, calendarConnected, connectGoogleCalendar } = useAuth();
  const [items, setItems] = useState<ActionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');

  const [editing, setEditing] = useState<ActionItem | null>(null);
  const [draft, setDraft] = useState({ title: '', description: '', owner: '', deadline: '', priority: 'normal', status: 'pending' });
  const [syncItem, setSyncItem] = useState<ActionItem | null>(null);
  const [reminderMinutes, setReminderMinutes] = useState<number>(user?.default_reminder_minutes ?? 30);
  const [syncing, setSyncing] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{ action_items: ActionItem[] }>('/api/action-items');
      setItems(data.action_items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load action items.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const openEdit = (item: ActionItem) => {
    setEditing(item);
    setDraft({
      title: item.title,
      description: item.description,
      owner: item.owner || '',
      deadline: item.deadline || '',
      priority: item.priority,
      status: item.status,
    });
  };

  const saveEdit = async () => {
    if (!editing) return;
    setError(null);
    try {
      await apiRequest(`/api/action-items/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: draft.title,
          description: draft.description,
          owner: draft.owner.trim() || null,
          deadline: draft.deadline.trim() || null,
          priority: draft.priority,
          status: draft.status,
        }),
      });
      setEditing(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update task.');
    }
  };

  const openSync = async (item: ActionItem) => {
    setError(null);
    if (!calendarConnected) {
      try {
        await connectGoogleCalendar();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Please connect Google Calendar.');
        return;
      }
    }
    setReminderMinutes(item.calendar_reminder_minutes ?? user?.default_reminder_minutes ?? 30);
    setSyncItem(item);
  };

  const confirmSync = async () => {
    if (!syncItem) return;
    setSyncing(true);
    setError(null);
    try {
      const res = await apiRequest<{ start_summary: string }>(`/api/calendar/push-action-item/${syncItem.id}`, {
        method: 'POST',
        includeCalendarToken: true,
        body: JSON.stringify({ reminder_minutes: reminderMinutes }),
      });
      setNotice(`Synced "${syncItem.title}" to Google Calendar (${res.start_summary}).`);
      setSyncItem(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Calendar sync failed.');
    } finally {
      setSyncing(false);
    }
  };

  const filtered = items.filter((item) => {
    if (filter === 'pending' && !['pending', 'in_progress'].includes(item.status)) return false;
    if (filter === 'missing_owner' && item.owner) return false;
    if (filter === 'missing_deadline' && item.deadline) return false;
    if (filter === 'completed' && item.status !== 'completed') return false;
    if (filter === 'synced' && !item.calendar_event_id) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return `${item.task_code} ${item.title} ${item.description} ${item.owner || ''} ${item.meeting_title || ''}`.toLowerCase().includes(q);
    }
    return true;
  });

  const filters: { key: FilterKey; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'pending', label: 'Pending' },
    { key: 'missing_owner', label: 'Missing Owner' },
    { key: 'missing_deadline', label: 'Missing Deadline' },
    { key: 'synced', label: 'On Calendar' },
    { key: 'completed', label: 'Completed' },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
          Action Item Management
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Review, edit, assign owners, fill missing deadlines, and sync tasks to Google Calendar across all meetings.
        </p>
      </div>

      {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">{notice}</div>}
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">{error}</div>}

      <div className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
            {filters.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setFilter(f.key)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  filter === f.key ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search tasks, owners, meetings..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-9 pr-3 text-xs focus:border-indigo-700 focus:bg-white focus:outline-none"
            />
          </div>
        </div>

        {loading ? (
          <div className="p-6"><div className="h-40 animate-pulse rounded-lg bg-slate-100" /></div>
        ) : filtered.length === 0 ? (
          <p className="px-6 py-12 text-center text-sm text-slate-500">
            No action items match your current filter.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                  <th className="px-6 py-3">Task ID</th>
                  <th className="px-4 py-3">Task &amp; Meeting</th>
                  <th className="px-4 py-3">Owner</th>
                  <th className="px-4 py-3">Deadline</th>
                  <th className="px-4 py-3">Priority / Status</th>
                  <th className="px-4 py-3">Calendar</th>
                  <th className="px-6 py-3 text-right">Edit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((item) => {
                  const st = actionStatusMeta(item.status);
                  const pr = priorityMeta(item.priority);
                  return (
                    <tr key={item.id} className="align-top hover:bg-slate-50">
                      <td className="px-6 py-3.5 font-mono text-xs tabular-nums text-slate-500 whitespace-nowrap">
                        {item.task_code}
                      </td>
                      <td className="px-4 py-3.5 max-w-sm">
                        <p className="font-medium text-slate-900">{item.title}</p>
                        <p className="mt-0.5 text-xs text-slate-500">
                          <Link to={`/meetings/${item.meeting_id}/analysis`} className="hover:text-indigo-800 hover:underline">
                            {item.meeting_title}
                          </Link>
                          {item.evidence_line ? ` · L${item.evidence_line}` : ''}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 text-xs whitespace-nowrap">
                        <span className={item.owner ? 'font-medium text-slate-800' : 'font-medium text-red-700'}>
                          {item.owner || 'Unassigned'}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 font-mono text-xs tabular-nums whitespace-nowrap">
                        <span className={item.deadline ? 'text-slate-800' : 'font-sans font-medium text-red-700'}>
                          {item.deadline || 'Not specified'}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-xs whitespace-nowrap">
                        <div className={pr.colorClass}>{pr.label}</div>
                        <div className={`mt-0.5 font-medium ${st.colorClass}`}>{st.label}</div>
                      </td>
                      <td className="px-4 py-3.5 text-xs whitespace-nowrap">
                        {item.calendar_event_link ? (
                          <a href={item.calendar_event_link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline">
                            Synced <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <button type="button" onClick={() => void openSync(item)} className="inline-flex items-center gap-1 font-medium text-indigo-800 hover:underline">
                            <Calendar className="h-3 w-3" /> Add
                          </button>
                        )}
                      </td>
                      <td className="px-6 py-3.5 text-right">
                        <button type="button" onClick={() => openEdit(item)} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900" aria-label="Edit task">
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmModal open={Boolean(editing)} title="Edit Action Item" description="Changes persist to SQLite and are kept safe when regenerating analysis reports." confirmLabel="Save Changes" onConfirm={() => void saveEdit()} onCancel={() => setEditing(null)}>
        <div className="space-y-3">
          <input type="text" value={draft.title} onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))} placeholder="Task title" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          <textarea rows={3} value={draft.description} onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))} placeholder="Task description" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          <div className="grid grid-cols-2 gap-3">
            <input type="text" value={draft.owner} onChange={(e) => setDraft((d) => ({ ...d, owner: e.target.value }))} placeholder="Owner (Unassigned)" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <input type="text" value={draft.deadline} onChange={(e) => setDraft((d) => ({ ...d, deadline: e.target.value }))} placeholder="Deadline (Not specified)" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <select value={draft.priority} onChange={(e) => setDraft((d) => ({ ...d, priority: e.target.value }))} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">
              <option value="high">High priority</option>
              <option value="normal">Normal priority</option>
              <option value="low">Low priority</option>
            </select>
            <select value={draft.status} onChange={(e) => setDraft((d) => ({ ...d, status: e.target.value }))} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">
              <option value="pending">Pending</option>
              <option value="in_progress">In Progress</option>
              <option value="completed">Completed</option>
              <option value="rejected">Rejected</option>
            </select>
          </div>
        </div>
      </ConfirmModal>

      <ConfirmModal open={Boolean(syncItem)} title="Add Action Item to Google Calendar?" description={`Schedule "${syncItem?.title || ''}" with a reminder (${formatReminderLabel(reminderMinutes)}).`} confirmLabel="Save to Calendar" busy={syncing} onConfirm={() => void confirmSync()} onCancel={() => setSyncItem(null)}>
        <select value={reminderMinutes} onChange={(e) => setReminderMinutes(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
          <option value={0}>At deadline time</option>
          <option value={15}>15 minutes before</option>
          <option value={30}>30 minutes before</option>
          <option value={60}>1 hour before</option>
          <option value={180}>3 hours before</option>
          <option value={1440}>1 day before</option>
        </select>
      </ConfirmModal>
    </div>
  );
}
