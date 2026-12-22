import { useEffect, useState, type FormEvent } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { Play, Plus, Trash2 } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { DEMO_EVALUATION_SAMPLE } from '../lib/demoTranscript';
import { LiveStreamPanel } from '../components/LiveStreamPanel';
import { ConfirmModal } from '../components/ConfirmModal';
import type { CategoryMetrics, EvaluationDataset } from '../types';

function pct(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return 'N/A';
  return `${(val * 100).toFixed(1)}%`;
}

export function EvaluationPage() {
  const { streamEvents, clearStreamEvents } = useAuth();
  const [datasets, setDatasets] = useState<EvaluationDataset[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);

  // Create dataset modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newTranscript, setNewTranscript] = useState('');

  // Add annotation form
  const [annType, setAnnType] = useState<'decision' | 'action_item'>('action_item');
  const [annTitle, setAnnTitle] = useState('');
  const [annDesc, setAnnDesc] = useState('');
  const [annOwner, setAnnOwner] = useState('');
  const [annDeadline, setAnnDeadline] = useState('');

  const loadDatasets = async (preserveId?: number | null) => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{ datasets: EvaluationDataset[] }>('/api/evaluation/datasets');
      setDatasets(data.datasets);
      const nextId = preserveId ?? selectedId;
      if (nextId && data.datasets.some((d) => d.id === nextId)) {
        setSelectedId(nextId);
      } else {
        setSelectedId(data.datasets[0]?.id ?? null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load evaluation datasets.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDatasets();
  }, []);

  const selected = datasets.find((d) => d.id === selectedId) || null;
  const jobEvents = activeJobId ? streamEvents.filter((e) => e.job_id === activeJobId) : [];

  const handleLoadSampleDataset = async () => {
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ dataset: EvaluationDataset }>('/api/evaluation/datasets', {
        method: 'POST',
        body: JSON.stringify(DEMO_EVALUATION_SAMPLE),
      });
      await loadDatasets(res.dataset.id);
      setNotice('Created sample benchmark dataset with ground-truth annotations. Click "Run Evaluation" to compute live Precision, Recall, and F1.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create sample dataset.');
    }
  };

  const handleCreateDataset = async () => {
    setError(null);
    try {
      const res = await apiRequest<{ dataset: EvaluationDataset }>('/api/evaluation/datasets', {
        method: 'POST',
        body: JSON.stringify({
          name: newName.trim(),
          description: newDesc.trim(),
          transcript_text: newTranscript.trim(),
          annotations: [],
        }),
      });
      setCreateOpen(false);
      setNewName('');
      setNewDesc('');
      setNewTranscript('');
      await loadDatasets(res.dataset.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create dataset.');
    }
  };

  const handleDeleteDataset = async (id: number) => {
    try {
      await apiRequest(`/api/evaluation/datasets/${id}`, { method: 'DELETE' });
      await loadDatasets(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete dataset.');
    }
  };

  const handleAddAnnotation = async (e: FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setError(null);
    try {
      const res = await apiRequest<{ dataset: EvaluationDataset }>(`/api/evaluation/datasets/${selected.id}/annotations`, {
        method: 'POST',
        body: JSON.stringify({
          annotation_type: annType,
          title: annType === 'action_item' ? annTitle.trim() : '',
          description: annDesc.trim(),
          owner: annType === 'action_item' ? annOwner.trim() || null : null,
          deadline: annType === 'action_item' ? annDeadline.trim() || null : null,
        }),
      });
      setDatasets((prev) => prev.map((d) => (d.id === res.dataset.id ? res.dataset : d)));
      setAnnTitle('');
      setAnnDesc('');
      setAnnOwner('');
      setAnnDeadline('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add annotation.');
    }
  };

  const handleDeleteAnnotation = async (annId: number) => {
    try {
      const res = await apiRequest<{ dataset: EvaluationDataset }>(`/api/evaluation/annotations/${annId}`, {
        method: 'DELETE',
      });
      setDatasets((prev) => prev.map((d) => (d.id === res.dataset.id ? res.dataset : d)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete annotation.');
    }
  };

  const handleRunEvaluation = async () => {
    if (!selected) return;
    setError(null);
    setNotice(null);
    const jobId = `eval-${selected.id}-${Date.now()}`;
    clearStreamEvents();
    setActiveJobId(jobId);
    setRunning(true);
    try {
      const res = await apiRequest<{ dataset: EvaluationDataset }>(`/api/evaluation/datasets/${selected.id}/run`, {
        method: 'POST',
        body: JSON.stringify({ job_id: jobId }),
      });
      setDatasets((prev) => prev.map((d) => (d.id === res.dataset.id ? res.dataset : d)));
      setNotice('Live evaluation complete. Metrics calculated directly from Groq extraction vs your ground-truth annotations.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Evaluation run failed.');
    } finally {
      setRunning(false);
    }
  };

  const metricRows: { label: string; m: CategoryMetrics }[] = selected?.metrics
    ? [
        { label: 'Decisions', m: selected.metrics.decisions },
        { label: 'Action Items', m: selected.metrics.action_items },
        { label: 'Owners', m: selected.metrics.owners },
        { label: 'Deadlines', m: selected.metrics.deadlines },
      ]
    : [];

  const chartData = metricRows.map((r) => ({
    name: r.label,
    Precision: r.m.precision !== null ? Math.round(r.m.precision * 1000) / 10 : 0,
    Recall: r.m.recall !== null ? Math.round(r.m.recall * 1000) / 10 : 0,
    F1: r.m.f1 !== null ? Math.round(r.m.f1 * 1000) / 10 : 0,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
            Evaluation Dashboard
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Compare live Groq extractions against manually annotated ground-truth transcripts to measure TP, FP, FN, Precision, Recall, and F1.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button type="button" onClick={() => void handleLoadSampleDataset()} className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
            Load Sample Benchmark
          </button>
          <button type="button" onClick={() => setCreateOpen(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800">
            <Plus className="h-3.5 w-3.5" /> New Dataset
          </button>
        </div>
      </div>

      <LiveStreamPanel events={jobEvents} active={running} title="Live Evaluation Run" />

      {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">{notice}</div>}
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">{error}</div>}

      {loading ? (
        <div className="h-64 animate-pulse rounded-xl border border-slate-200 bg-white" />
      ) : datasets.length === 0 ? (
        <section className="rounded-xl border border-slate-200 bg-white px-6 py-14 text-center">
          <h2 className="font-display text-lg font-semibold text-slate-900">No evaluation datasets yet</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-600">
            Create an evaluation dataset with expected decisions and action items, or load the clearly labeled sample benchmark to compute real extraction metrics.
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <button type="button" onClick={() => void handleLoadSampleDataset()} className="rounded-lg bg-indigo-800 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-900">
              Load Sample Benchmark
            </button>
          </div>
        </section>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Dataset Selector Sidebar */}
          <aside className="space-y-2 lg:col-span-3">
            {datasets.map((ds) => (
              <div
                key={ds.id}
                className={`rounded-xl border p-4 transition-colors ${
                  ds.id === selectedId
                    ? 'border-indigo-700 bg-indigo-50/40'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setSelectedId(ds.id)}
                  className="w-full text-left"
                >
                  <p className="text-sm font-semibold text-slate-900">{ds.name}</p>
                  <p className="mt-1 font-mono text-[11px] tabular-nums text-slate-500">
                    {ds.annotations.length} ground-truth item(s)
                    {ds.metrics?.overall.f1 !== null && ds.metrics?.overall.f1 !== undefined
                      ? ` · F1 ${pct(ds.metrics.overall.f1)}`
                      : ' · Not run'}
                  </p>
                </button>
              </div>
            ))}
          </aside>

          {/* Active Dataset Workspace */}
          {selected && (
            <div className="space-y-6 lg:col-span-9">
              <section className="rounded-xl border border-slate-200 bg-white p-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">{selected.name}</h2>
                    <p className="mt-1 text-xs text-slate-500">
                      {selected.description || 'Manually annotated ground-truth evaluation dataset.'}
                      {selected.last_run_at ? ` · Last run: ${selected.last_run_at}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleRunEvaluation()}
                      disabled={running || selected.annotations.length === 0}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-800 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-900 disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5" /> {running ? 'Evaluating...' : 'Run Evaluation'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteDataset(selected.id)}
                      className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-red-50 hover:text-red-700"
                      aria-label="Delete dataset"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <details className="mt-4">
                  <summary className="cursor-pointer text-xs font-medium text-indigo-800 hover:underline">
                    View evaluation transcript
                  </summary>
                  <pre className="mt-2 max-h-56 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs whitespace-pre-wrap text-slate-700">
                    {selected.transcript_text}
                  </pre>
                </details>
              </section>

              {/* Metrics Table + Chart */}
              {selected.metrics && (
                <section className="rounded-xl border border-slate-200 bg-white p-6">
                  <h3 className="text-sm font-semibold text-slate-900">Computed Evaluation Metrics</h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Precision = TP / (TP + FP) · Recall = TP / (TP + FN) · F1 = 2 × P × R / (P + R). Zero denominators safely display N/A.
                  </p>

                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full min-w-[600px] text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 font-medium text-slate-500">
                          <th className="py-2.5 pr-4">Category</th>
                          <th className="px-3 py-2.5 text-right">TP</th>
                          <th className="px-3 py-2.5 text-right">FP</th>
                          <th className="px-3 py-2.5 text-right">FN</th>
                          <th className="px-3 py-2.5 text-right">Precision</th>
                          <th className="px-3 py-2.5 text-right">Recall</th>
                          <th className="pl-3 py-2.5 text-right">F1-Score</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                        {metricRows.map((row) => (
                          <tr key={row.label}>
                            <td className="py-2.5 pr-4 font-sans font-medium text-slate-900">{row.label}</td>
                            <td className="px-3 py-2.5 text-right text-emerald-700">{row.m.tp}</td>
                            <td className="px-3 py-2.5 text-right text-amber-700">{row.m.fp}</td>
                            <td className="px-3 py-2.5 text-right text-red-700">{row.m.fn}</td>
                            <td className="px-3 py-2.5 text-right text-slate-800">{pct(row.m.precision)}</td>
                            <td className="px-3 py-2.5 text-right text-slate-800">{pct(row.m.recall)}</td>
                            <td className="pl-3 py-2.5 text-right font-semibold text-indigo-800">{pct(row.m.f1)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="mt-6 h-60 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartData} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                        <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#475569' }} />
                        <YAxis domain={[0, 100]} unit="%" tick={{ fontSize: 11, fill: '#64748b' }} />
                        <Tooltip formatter={(v) => `${v}%`} />
                        <Legend wrapperStyle={{ fontSize: '12px' }} />
                        <Bar dataKey="Precision" fill="#1e293b" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="Recall" fill="#3730a3" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="F1" fill="#15803d" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </section>
              )}

              {/* Mismatch Inspection Table */}
              {selected.comparison && selected.comparison.length > 0 && (
                <section className="rounded-xl border border-slate-200 bg-white">
                  <div className="border-b border-slate-200 px-6 py-4">
                    <h3 className="text-sm font-semibold text-slate-900">Prediction vs Ground-Truth Inspection</h3>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {selected.comparison.map((c, idx) => (
                      <div key={idx} className="px-6 py-3.5 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`font-mono font-semibold uppercase ${c.status === 'tp' ? 'text-emerald-700' : c.status === 'fp' ? 'text-amber-700' : 'text-red-700'}`}>
                            {c.status}
                          </span>
                          <span className="text-slate-300">·</span>
                          <span className="capitalize text-slate-600">{c.category.replace('_', ' ')}</span>
                          {c.similarity > 0 && (
                            <>
                              <span className="text-slate-300">·</span>
                              <span className="font-mono text-slate-500">sim {(c.similarity * 100).toFixed(0)}%</span>
                            </>
                          )}
                        </div>
                        <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
                          <div>
                            <span className="text-slate-400">Expected: </span>
                            <span className="text-slate-800">{c.expected_text || '—'}</span>
                            {(c.expected_owner || c.expected_deadline) && (
                              <span className="block font-mono text-[11px] text-slate-500">
                                Owner: {c.expected_owner || 'None'} · Deadline: {c.expected_deadline || 'None'}
                              </span>
                            )}
                          </div>
                          <div>
                            <span className="text-slate-400">Predicted: </span>
                            <span className="text-slate-800">{c.predicted_text || '—'}</span>
                            {(c.predicted_owner || c.predicted_deadline) && (
                              <span className="block font-mono text-[11px] text-slate-500">
                                Owner: {c.predicted_owner || 'None'} · Deadline: {c.predicted_deadline || 'None'}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Ground Truth Annotations Editor */}
              <section className="rounded-xl border border-slate-200 bg-white p-6">
                <h3 className="text-sm font-semibold text-slate-900">
                  Ground-Truth Annotations ({selected.annotations.length})
                </h3>
                <div className="mt-3 divide-y divide-slate-100">
                  {selected.annotations.map((ann) => (
                    <div key={ann.id} className="flex items-start justify-between gap-4 py-3 text-xs">
                      <div>
                        <span className="font-medium capitalize text-indigo-800">
                          {ann.annotation_type.replace('_', ' ')}
                        </span>
                        <p className="mt-0.5 text-sm text-slate-900">
                          {ann.title ? <span className="font-medium">{ann.title}: </span> : null}
                          {ann.description}
                        </p>
                        {ann.annotation_type === 'action_item' && (
                          <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                            Owner: {ann.owner || 'Unassigned'} · Deadline: {ann.deadline || 'Not specified'}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDeleteAnnotation(ann.id)}
                        className="rounded-md p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
                        aria-label="Delete annotation"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                <form onSubmit={(e) => void handleAddAnnotation(e)} className="mt-5 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2">
                  <select value={annType} onChange={(e) => setAnnType(e.target.value as 'decision' | 'action_item')} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
                    <option value="action_item">Expected Action Item</option>
                    <option value="decision">Expected Explicit Decision</option>
                  </select>
                  {annType === 'action_item' && (
                    <input type="text" value={annTitle} onChange={(e) => setAnnTitle(e.target.value)} placeholder="Short task title" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
                  )}
                  <input type="text" required value={annDesc} onChange={(e) => setAnnDesc(e.target.value)} placeholder="Expected description" className="rounded-lg border border-slate-300 px-3 py-2 text-xs sm:col-span-2" />
                  {annType === 'action_item' && (
                    <>
                      <input type="text" value={annOwner} onChange={(e) => setAnnOwner(e.target.value)} placeholder="Expected owner (optional)" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
                      <input type="text" value={annDeadline} onChange={(e) => setAnnDeadline(e.target.value)} placeholder="Expected deadline YYYY-MM-DD (optional)" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
                    </>
                  )}
                  <div className="sm:col-span-2">
                    <button type="submit" className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800">
                      Add Annotation
                    </button>
                  </div>
                </form>
              </section>
            </div>
          )}
        </div>
      )}

      <ConfirmModal open={createOpen} title="Create Evaluation Dataset" description="Provide a meeting transcript to annotate manually and benchmark Groq extraction accuracy." confirmLabel="Create Dataset" onConfirm={() => void handleCreateDataset()} onCancel={() => setCreateOpen(false)}>
        <div className="space-y-3">
          <input type="text" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Dataset name" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          <input type="text" value={newDesc} onChange={(e) => setNewDesc(e.target.value)} placeholder="Short description (optional)" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          <textarea rows={7} value={newTranscript} onChange={(e) => setNewTranscript(e.target.value)} placeholder="Paste annotated transcript here..." className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs" />
        </div>
      </ConfirmModal>
    </div>
  );
}
