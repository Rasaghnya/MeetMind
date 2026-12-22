import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, Trash2, PlusSquare } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { ConfirmModal } from '../components/ConfirmModal';
import type { MeetingSummary } from '../types';

export function MeetingHistoryPage() {
  const [meetings, setMeetings] = useState<MeetingSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<MeetingSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{ meetings: MeetingSummary[] }>('/api/meetings');
      setMeetings(data.meetings);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load meeting history.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/meetings/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete meeting.');
    } finally {
      setDeleting(false);
    }
  };

  const filtered = meetings.filter((m) => {
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return `${m.title} ${m.participants.join(' ')} ${m.summary || ''}`.toLowerCase().includes(q);
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
            Meeting History
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Browse all saved transcripts, analysis reports, and source metadata for your account.
          </p>
        </div>
        <Link to="/meetings/new" className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-800 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-900">
          <PlusSquare className="h-3.5 w-3.5" /> New Analysis
        </Link>
      </div>

      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">{error}</div>}

      <div className="rounded-xl border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-3.5">
          <div className="relative w-full max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search meetings or participants..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-9 pr-3 text-xs focus:border-indigo-700 focus:bg-white focus:outline-none"
            />
          </div>
        </div>

        {loading ? (
          <div className="p-6"><div className="h-36 animate-pulse rounded-lg bg-slate-100" /></div>
        ) : filtered.length === 0 ? (
          <p className="px-6 py-12 text-center text-sm text-slate-500">
            {meetings.length === 0 ? 'No meetings saved yet.' : 'No meetings match your search.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                  <th className="px-6 py-3">Meeting</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Source</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Decisions</th>
                  <th className="px-4 py-3 text-right">Tasks</th>
                  <th className="px-6 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50">
                    <td className="px-6 py-3.5">
                      <Link to={m.status === 'analyzed' ? `/meetings/${m.id}/analysis` : `/meetings/${m.id}/transcript`} className="font-medium text-slate-900 hover:text-indigo-800">
                        {m.title}
                      </Link>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {m.line_count} transcript line(s)
                        {m.participants.length > 0 ? ` · ${m.participants.join(', ')}` : ''}
                      </p>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs tabular-nums text-slate-600">{m.meeting_date}</td>
                    <td className="px-4 py-3.5 text-xs capitalize text-slate-600">{m.source_type}</td>
                    <td className="px-4 py-3.5 text-xs">
                      <span className={m.status === 'analyzed' ? 'font-medium text-emerald-700' : m.status === 'error' ? 'font-medium text-red-700' : 'text-amber-700'}>
                        {m.status === 'analyzed' ? 'Analyzed' : m.status === 'error' ? 'Needs retry' : m.status === 'processing' ? 'Processing' : 'Draft'}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-slate-700">{m.decisions_count}</td>
                    <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-slate-700">{m.action_items_count}</td>
                    <td className="px-6 py-3.5 text-right text-xs whitespace-nowrap">
                      <div className="inline-flex items-center gap-3">
                        <Link to={`/meetings/${m.id}/transcript`} className="text-slate-600 hover:text-slate-900">Transcript</Link>
                        <Link to={`/meetings/${m.id}/analysis`} className="font-medium text-indigo-800 hover:underline">Report</Link>
                        <button type="button" onClick={() => setDeleteTarget(m)} className="rounded-md p-1 text-slate-400 hover:bg-red-50 hover:text-red-700" aria-label="Delete meeting">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete Meeting?"
        description={`This will permanently remove "${deleteTarget?.title || ''}", its transcript, extracted decisions, action items, and evidence references from MeetMind.`}
        confirmLabel="Delete Meeting"
        tone="danger"
        busy={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
