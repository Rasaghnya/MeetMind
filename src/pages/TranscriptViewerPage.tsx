import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Search, Edit3, RefreshCw, ArrowRight, Save } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { LiveStreamPanel } from '../components/LiveStreamPanel';
import type { FullMeeting } from '../types';

export function TranscriptViewerPage() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { streamEvents, clearStreamEvents } = useAuth();

  const highlightLineParam = searchParams.get('line');
  const highlightLine = highlightLineParam ? Number(highlightLineParam) : null;

  const [meeting, setMeeting] = useState<FullMeeting | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [saving, setSaving] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const highlightRef = useRef<HTMLDivElement | null>(null);

  const loadMeeting = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{ meeting: FullMeeting }>(`/api/meetings/${id}`);
      setMeeting(data.meeting);
      setDraftText(data.meeting.transcript?.raw_text || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load transcript.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadMeeting();
  }, [id]);

  useEffect(() => {
    if (!loading && highlightLine && highlightRef.current) {
      highlightRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [loading, highlightLine]);

  const handleSaveTranscript = async () => {
    if (!meeting) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const data = await apiRequest<{ meeting: FullMeeting }>(`/api/meetings/${meeting.id}/transcript`, {
        method: 'PUT',
        body: JSON.stringify({ raw_text: draftText }),
      });
      setMeeting(data.meeting);
      setEditing(false);
      setNotice('Transcript saved. Regenerate the analysis to update unconfirmed AI items while keeping your confirmed edits intact.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save transcript.');
    } finally {
      setSaving(false);
    }
  };

  const handleRegenerate = async () => {
    if (!meeting) return;
    setError(null);
    setNotice(null);
    const jobId = `regen-${meeting.id}-${Date.now()}`;
    clearStreamEvents();
    setActiveJobId(jobId);
    setRegenerating(true);
    try {
      const endpoint = meeting.report ? `/api/meetings/${meeting.id}/regenerate` : `/api/meetings/${meeting.id}/analyze`;
      await apiRequest(endpoint, {
        method: 'POST',
        body: JSON.stringify({ job_id: jobId }),
      });
      navigate(`/meetings/${meeting.id}/analysis`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Analysis failed.');
    } finally {
      setRegenerating(false);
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

  const lines = meeting.transcript?.parsed_lines || [];
  const filteredLines = search.trim()
    ? lines.filter((l) =>
        `${l.speaker || ''} ${l.text}`.toLowerCase().includes(search.trim().toLowerCase())
      )
    : lines;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
            {meeting.title}
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            {meeting.meeting_date} · {meeting.transcript?.line_count || 0} lines ·{' '}
            {meeting.transcript?.has_speakers ? 'Speakers preserved' : 'No speaker labels'} ·{' '}
            {meeting.transcript?.has_timestamps ? 'Timestamps preserved' : 'No timestamps in source'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {!editing ? (
            <button
              type="button"
              onClick={() => {
                setDraftText(meeting.transcript?.raw_text || '');
                setEditing(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Edit3 className="h-3.5 w-3.5" /> Edit Transcript
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel Edit
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleRegenerate()}
            disabled={regenerating || editing}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-800 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-900 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${regenerating ? 'animate-spin' : ''}`} />
            {meeting.report ? 'Regenerate Analysis' : 'Run Groq Analysis'}
          </button>
          {meeting.report && (
            <Link
              to={`/meetings/${meeting.id}/analysis`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50"
            >
              View Report <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          )}
        </div>
      </div>

      <LiveStreamPanel events={jobEvents} active={regenerating} title="Live Analysis Status" />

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

      {editing ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <p className="mb-3 text-xs text-slate-600">
            Correct transcription errors, speaker names, or deadlines below. Confirmed decisions and edited tasks will be preserved when you regenerate the report.
          </p>
          <textarea
            rows={18}
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
            className="block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-3 font-mono text-xs leading-relaxed text-slate-900 focus:border-indigo-700 focus:outline-none"
          />
          <div className="mt-4 flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleSaveTranscript()}
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60"
            >
              <Save className="h-3.5 w-3.5" /> {saving ? 'Saving...' : 'Save Transcript'}
            </button>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
            <div className="relative w-full max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search transcript text or speaker..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-700 focus:bg-white focus:outline-none"
              />
            </div>
            {highlightLine && (
              <span className="font-mono text-xs text-indigo-800">
                Highlighted evidence line: L{highlightLine}
              </span>
            )}
          </div>

          <div className="divide-y divide-slate-100">
            {filteredLines.length === 0 ? (
              <p className="px-6 py-10 text-center text-sm text-slate-500">
                No transcript lines match your search.
              </p>
            ) : (
              filteredLines.map((line) => {
                const isHighlighted = highlightLine === line.line_number;
                return (
                  <div
                    key={line.line_number}
                    ref={isHighlighted ? highlightRef : null}
                    className={`flex gap-4 px-5 py-3 text-sm transition-colors ${
                      isHighlighted ? 'bg-amber-50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <span className="w-10 shrink-0 font-mono text-xs tabular-nums text-slate-400">
                      L{line.line_number}
                    </span>
                    <div className="min-w-0 flex-1">
                      {(line.speaker || line.timestamp) && (
                        <div className="mb-0.5 flex flex-wrap items-center gap-2 text-xs">
                          {line.speaker && (
                            <span className="font-semibold text-slate-900">{line.speaker}</span>
                          )}
                          {line.timestamp && (
                            <span className="font-mono tabular-nums text-slate-500">
                              {line.timestamp}
                            </span>
                          )}
                        </div>
                      )}
                      <p className="leading-relaxed text-slate-700">{line.text}</p>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
