import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { classificationMeta, reviewStatusMeta } from '../components/ClassificationText';
import type { Decision } from '../types';

type ClassFilter = 'all' | 'explicit' | 'inferred' | 'ai_suggestion';

export function DecisionsPage() {
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ClassFilter>('all');

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{ decisions: Decision[] }>('/api/decisions');
      setDecisions(data.decisions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load decisions.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const updateDecision = async (id: number, review_status: 'confirmed' | 'rejected') => {
    try {
      await apiRequest(`/api/decisions/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ review_status }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update decision.');
    }
  };

  const filtered = decisions.filter((d) => (filter === 'all' ? true : d.classification === filter));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
          Decision Tracking
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Inspect explicitly confirmed decisions separately from inferred interpretations and AI-generated suggestions.
        </p>
      </div>

      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">{error}</div>}

      <div className="rounded-xl border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-3.5">
          <div className="inline-flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
            {[
              { key: 'all', label: 'All Entries' },
              { key: 'explicit', label: 'Explicit Decisions' },
              { key: 'inferred', label: 'Inferred Interpretations' },
              { key: 'ai_suggestion', label: 'AI Suggestions' },
            ].map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setFilter(t.key as ClassFilter)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  filter === t.key ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="p-6"><div className="h-36 animate-pulse rounded-lg bg-slate-100" /></div>
        ) : filtered.length === 0 ? (
          <p className="px-6 py-12 text-center text-sm text-slate-500">No decisions found for this filter.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {filtered.map((d) => {
              const cls = classificationMeta(d.classification);
              const rev = reviewStatusMeta(d.review_status);
              return (
                <div key={d.id} className="px-6 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className={`font-medium ${cls.colorClass}`}>{cls.label}</span>
                        <span className="text-slate-300">·</span>
                        <span className={`font-medium ${rev.colorClass}`}>{rev.label}</span>
                        <span className="text-slate-300">·</span>
                        <span className="font-mono tabular-nums text-slate-500">{Math.round(d.confidence * 100)}% conf</span>
                        <span className="text-slate-300">·</span>
                        <Link to={`/meetings/${d.meeting_id}/analysis`} className="text-slate-600 hover:text-indigo-800 hover:underline">
                          {d.meeting_title}
                        </Link>
                      </div>
                      <p className="mt-1.5 text-sm font-medium text-slate-900">{d.description}</p>
                      {d.evidence_quote && (
                        <p className="mt-1.5 text-xs text-slate-600">
                          &ldquo;{d.evidence_quote}&rdquo;
                          {d.evidence_line && (
                            <Link to={`/meetings/${d.meeting_id}/transcript?line=${d.evidence_line}`} className="ml-2 font-mono text-indigo-800 hover:underline">
                              L{d.evidence_line}
                            </Link>
                          )}
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <button type="button" onClick={() => void updateDecision(d.id, 'confirmed')} className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100">
                        <Check className="h-3.5 w-3.5" /> Confirm
                      </button>
                      <button type="button" onClick={() => void updateDecision(d.id, 'rejected')} className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50">
                        <X className="h-3.5 w-3.5" /> Reject
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
