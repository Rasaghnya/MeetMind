import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../lib/api';
import type { UnresolvedPoint } from '../types';

export function UnresolvedPage() {
  const [points, setPoints] = useState<UnresolvedPoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showResolved, setShowResolved] = useState(false);
  const [notes, setNotes] = useState<Record<number, string>>({});

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{ unresolved_points: UnresolvedPoint[] }>('/api/unresolved');
      setPoints(data.unresolved_points);
      const map: Record<number, string> = {};
      data.unresolved_points.forEach((p) => {
        map[p.id] = p.resolution_note || '';
      });
      setNotes(map);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load unresolved points.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const toggleResolve = async (u: UnresolvedPoint) => {
    setError(null);
    try {
      await apiRequest(`/api/unresolved/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          is_resolved: !u.is_resolved,
          resolution_note: notes[u.id] ?? '',
        }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update item.');
    }
  };

  const visible = points.filter((p) => (showResolved ? true : !p.is_resolved));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
            Unresolved Discussions
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Track open questions and deferred decisions until teams record a final resolution.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowResolved((v) => !v)}
          className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          {showResolved ? 'Hide Resolved Items' : 'Show Resolved Items'}
        </button>
      </div>

      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">{error}</div>}

      <div className="rounded-xl border border-slate-200 bg-white">
        {loading ? (
          <div className="p-6"><div className="h-32 animate-pulse rounded-lg bg-slate-100" /></div>
        ) : visible.length === 0 ? (
          <p className="px-6 py-12 text-center text-sm text-slate-500">
            {showResolved ? 'No unresolved discussion points recorded.' : 'No open unresolved discussion points.'}
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {visible.map((u) => (
              <div key={u.id} className="space-y-3 px-6 py-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className={`font-medium ${u.is_resolved ? 'text-emerald-700' : 'text-red-700'}`}>
                        {u.is_resolved ? 'Resolved' : 'Open'}
                      </span>
                      <span className="text-slate-300">·</span>
                      <Link to={`/meetings/${u.meeting_id}/analysis`} className="text-slate-600 hover:text-indigo-800 hover:underline">
                        {u.meeting_title}
                      </Link>
                      {u.evidence_line && (
                        <>
                          <span className="text-slate-300">·</span>
                          <Link to={`/meetings/${u.meeting_id}/transcript?line=${u.evidence_line}`} className="font-mono text-indigo-800 hover:underline">
                            L{u.evidence_line}
                          </Link>
                        </>
                      )}
                    </div>
                    <p className="mt-1.5 text-sm font-medium text-slate-900">{u.description}</p>
                    {u.context && <p className="mt-1 text-xs text-slate-600">{u.context}</p>}
                    {u.evidence_quote && (
                      <p className="mt-1.5 text-xs italic text-slate-500">&ldquo;{u.evidence_quote}&rdquo;</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void toggleResolve(u)}
                    className={`shrink-0 rounded-lg border px-3 py-1.5 text-xs font-medium ${
                      u.is_resolved
                        ? 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        : 'border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800'
                    }`}
                  >
                    {u.is_resolved ? 'Reopen' : 'Mark Resolved'}
                  </button>
                </div>

                <div>
                  <input
                    type="text"
                    value={notes[u.id] ?? ''}
                    onChange={(e) => setNotes((prev) => ({ ...prev, [u.id]: e.target.value }))}
                    placeholder="Add optional resolution note before marking resolved..."
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-800 focus:border-indigo-700 focus:bg-white focus:outline-none"
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
