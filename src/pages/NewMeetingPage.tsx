import { useState, type ChangeEvent, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { FileText, Upload, Mic, CheckCircle2, AlertCircle } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { DEMO_MEETING_SAMPLE } from '../lib/demoTranscript';
import { LiveStreamPanel } from '../components/LiveStreamPanel';
import type { FullMeeting } from '../types';

type InputMode = 'paste' | 'document' | 'audio';

interface CalendarPrefillState {
  title?: string;
  meeting_date?: string;
  participants?: string;
  calendar_event_id?: string;
  calendar_event_link?: string;
}

export function NewMeetingPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { streamEvents, clearStreamEvents } = useAuth();
  const prefill = (location.state as CalendarPrefillState | null) || null;

  const [mode, setMode] = useState<InputMode>('paste');
  const [title, setTitle] = useState(prefill?.title || '');
  const [meetingDate, setMeetingDate] = useState(
    prefill?.meeting_date || new Date().toISOString().slice(0, 10)
  );
  const [participants, setParticipants] = useState(prefill?.participants || '');
  const [transcript, setTranscript] = useState('');
  const [originalFilename, setOriginalFilename] = useState<string | null>(null);
  const [sourceType, setSourceType] = useState<'paste' | 'document' | 'audio' | 'calendar'>(
    prefill?.calendar_event_id ? 'calendar' : 'paste'
  );

  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const jobEvents = activeJobId
    ? streamEvents.filter((e) => e.job_id === activeJobId)
    : [];

  const handleLoadDemo = () => {
    setTitle(DEMO_MEETING_SAMPLE.title);
    setMeetingDate(DEMO_MEETING_SAMPLE.meeting_date);
    setParticipants(DEMO_MEETING_SAMPLE.participants);
    setTranscript(DEMO_MEETING_SAMPLE.transcript);
    setOriginalFilename(null);
    setSourceType('paste');
    setMode('paste');
    setUploadNotice('Loaded clearly labeled sample transcript for testing.');
    setError(null);
  };

  const handleDocumentUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setUploadNotice(null);

    const ext = file.name.toLowerCase();
    if (!ext.endsWith('.txt') && !ext.endsWith('.md') && !ext.endsWith('.pdf') && !ext.endsWith('.docx')) {
      setError('Unsupported document format. Please select a .txt, .pdf, or .docx file.');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setError('Document file exceeds the 15 MB limit.');
      return;
    }

    setUploading(true);
    setUploadProgress(25);
    try {
      const formData = new FormData();
      formData.append('file', file);
      setUploadProgress(60);
      const data = await apiRequest<{
        filename: string;
        text: string;
        line_count: number;
        has_speakers: boolean;
        has_timestamps: boolean;
      }>('/api/meetings/extract-file', {
        method: 'POST',
        body: formData,
      });
      setUploadProgress(100);
      setTranscript(data.text);
      setOriginalFilename(data.filename);
      setSourceType('document');
      if (!title.trim()) {
        setTitle(file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '));
      }
      setUploadNotice(
        `Extracted ${data.line_count} line(s) from ${data.filename}${data.has_speakers ? ' · Speaker labels detected' : ''}${data.has_timestamps ? ' · Timestamps preserved' : ''}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to extract transcript text.');
    } finally {
      setUploading(false);
    }
  };

  const handleAudioUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setUploadNotice(null);

    if (!file.type.startsWith('audio/') && !/\.(mp3|wav|m4a|ogg|webm|flac|aac)$/i.test(file.name)) {
      setError('Unsupported audio format. Upload MP3, WAV, M4A, OGG, WebM, or FLAC.');
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setError('Audio file exceeds the 25 MB limit.');
      return;
    }

    const jobId = `transcribe-${Date.now()}`;
    clearStreamEvents();
    setActiveJobId(jobId);
    setUploading(true);
    setUploadProgress(30);

    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('job_id', jobId);
      setUploadProgress(55);

      const data = await apiRequest<{
        filename: string;
        model: string;
        text: string;
        line_count: number;
        has_speakers: boolean;
        has_timestamps: boolean;
      }>('/api/meetings/transcribe-audio', {
        method: 'POST',
        body: formData,
      });

      setUploadProgress(100);
      setTranscript(data.text);
      setOriginalFilename(data.filename);
      setSourceType('audio');
      if (!title.trim()) {
        setTitle(file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '));
      }
      setUploadNotice(
        `Transcribed ${data.filename} using ${data.model} (${data.line_count} segments). Review the text below before running analysis.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Audio transcription failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e: FormEvent, runAnalysisNow: boolean) => {
    e.preventDefault();
    setError(null);
    if (title.trim().length < 2) {
      setError('Please enter a meeting title.');
      return;
    }
    if (transcript.trim().length < 10) {
      setError('Please provide a meeting transcript before continuing.');
      return;
    }

    setAnalyzing(true);
    const jobId = `analyze-${Date.now()}`;
    if (runAnalysisNow) {
      clearStreamEvents();
      setActiveJobId(jobId);
    }

    try {
      const created = await apiRequest<{ meeting: FullMeeting }>('/api/meetings', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          meeting_date: meetingDate,
          participants,
          transcript: transcript.trim(),
          source_type: sourceType,
          original_filename: originalFilename,
          calendar_event_id: prefill?.calendar_event_id || null,
          calendar_event_link: prefill?.calendar_event_link || null,
        }),
      });

      const meetingId = created.meeting.id;
      if (!runAnalysisNow) {
        navigate(`/meetings/${meetingId}/transcript`);
        return;
      }

      await apiRequest(`/api/meetings/${meetingId}/analyze`, {
        method: 'POST',
        body: JSON.stringify({ job_id: jobId }),
      });

      navigate(`/meetings/${meetingId}/analysis`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to analyze meeting transcript.');
    } finally {
      setAnalyzing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
            New Meeting Analysis
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Submit a transcript or audio recording to extract decisions, action items, owners, deadlines, and exact transcript evidence.
          </p>
        </div>
        <button
          type="button"
          onClick={handleLoadDemo}
          disabled={analyzing || uploading}
          className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          Load sample demo transcript
        </button>
      </div>

      {prefill?.calendar_event_id && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 px-4 py-3 text-xs text-indigo-900">
          Linked to Google Calendar event: <span className="font-semibold">{prefill.title}</span> ({prefill.meeting_date}).
        </div>
      )}

      <LiveStreamPanel
        events={jobEvents}
        active={uploading || analyzing}
        title={uploading && mode === 'audio' ? 'Audio Transcription Progress' : 'Groq Analysis Progress'}
      />

      <form onSubmit={(e) => void handleSubmit(e, true)} className="space-y-6">
        {/* Meeting Metadata */}
        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-sm font-semibold text-slate-900">Meeting Details</h2>
          <div className="mt-4 grid gap-4 md:grid-cols-3">
            <div className="md:col-span-2">
              <label htmlFor="meeting-title" className="block text-xs font-medium text-slate-700">
                Meeting title
              </label>
              <input
                id="meeting-title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Weekly Product & Engineering Sync"
                className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-700 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="meeting-date" className="block text-xs font-medium text-slate-700">
                Meeting date
              </label>
              <input
                id="meeting-date"
                type="date"
                required
                value={meetingDate}
                onChange={(e) => setMeetingDate(e.target.value)}
                className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 focus:border-indigo-700 focus:outline-none"
              />
            </div>
            <div className="md:col-span-3">
              <label htmlFor="meeting-participants" className="block text-xs font-medium text-slate-700">
                Participants (comma-separated, optional)
              </label>
              <input
                id="meeting-participants"
                type="text"
                value={participants}
                onChange={(e) => setParticipants(e.target.value)}
                placeholder="Maya Patel, David Chen, Elena Torres"
                className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-700 focus:outline-none"
              />
            </div>
          </div>
        </section>

        {/* Transcript Input Modes */}
        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Transcript Source</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Speaker labels and timestamps are preserved exactly as provided in your source.
              </p>
            </div>
            <div className="flex rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setMode('paste')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  mode === 'paste' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileText className="h-3.5 w-3.5" /> Paste Text
              </button>
              <button
                type="button"
                onClick={() => setMode('document')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  mode === 'document' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Upload className="h-3.5 w-3.5" /> TXT / PDF / DOCX
              </button>
              <button
                type="button"
                onClick={() => setMode('audio')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  mode === 'audio' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Mic className="h-3.5 w-3.5" /> Audio Recording
              </button>
            </div>
          </div>

          {mode === 'document' && (
            <div className="mt-5 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center">
              <p className="text-sm font-medium text-slate-800">
                Upload a transcript file (.txt, .md, .pdf, or .docx)
              </p>
              <p className="mt-1 text-xs text-slate-500">Maximum file size: 15 MB. Extracted text appears below for review.</p>
              <label className="mt-4 inline-flex cursor-pointer items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800">
                <Upload className="h-3.5 w-3.5" />
                <span>{uploading ? 'Extracting text...' : 'Choose Transcript File'}</span>
                <input
                  type="file"
                  accept=".txt,.md,.pdf,.docx,text/plain,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  onChange={(e) => void handleDocumentUpload(e)}
                  disabled={uploading || analyzing}
                  className="sr-only"
                />
              </label>
            </div>
          )}

          {mode === 'audio' && (
            <div className="mt-5 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center">
              <p className="text-sm font-medium text-slate-800">
                Upload a meeting recording for speech-to-text transcription
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Supported formats: MP3, WAV, M4A, OGG, WebM, FLAC (up to 25 MB). Transcribed via Groq Whisper speech-to-text with live WebSocket progress updates.
              </p>
              <label className="mt-4 inline-flex cursor-pointer items-center gap-2 rounded-lg bg-indigo-800 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-900">
                <Mic className="h-3.5 w-3.5" />
                <span>{uploading ? 'Transcribing audio...' : 'Choose Audio File'}</span>
                <input
                  type="file"
                  accept="audio/*,.mp3,.wav,.m4a,.ogg,.webm,.flac,.aac"
                  onChange={(e) => void handleAudioUpload(e)}
                  disabled={uploading || analyzing}
                  className="sr-only"
                />
              </label>
            </div>
          )}

          {uploading && uploadProgress > 0 && (
            <div className="mt-4">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div className="h-full bg-indigo-700 transition-all duration-300" style={{ width: `${uploadProgress}%` }} />
              </div>
            </div>
          )}

          {uploadNotice && (
            <div className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{uploadNotice}</span>
            </div>
          )}

          <div className="mt-5">
            <div className="flex items-center justify-between">
              <label htmlFor="meeting-transcript" className="block text-xs font-medium text-slate-700">
                Transcript content {originalFilename ? `(${originalFilename})` : ''}
              </label>
              <span className="font-mono text-[11px] tabular-nums text-slate-500">
                {transcript ? transcript.split('\n').filter((l) => l.trim()).length : 0} lines · {transcript.length} chars
              </span>
            </div>
            <textarea
              id="meeting-transcript"
              required
              rows={13}
              value={transcript}
              onChange={(e) => {
                setTranscript(e.target.value);
                if (sourceType === 'paste') setOriginalFilename(null);
              }}
              placeholder={`[00:00:15] Alice: Let's confirm the launch date for the API migration.\n[00:00:42] Ben: Agreed, we'll ship on 2027-01-15. I'll update the runbook before Friday.`}
              className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-3 font-mono text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-indigo-700 focus:outline-none"
            />
          </div>

          {error && (
            <div className="mt-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="mt-6 flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 pt-5">
            <button
              type="button"
              onClick={(e) => void handleSubmit(e, false)}
              disabled={analyzing || uploading}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Save Draft Only
            </button>
            <button
              type="submit"
              disabled={analyzing || uploading}
              className="rounded-lg bg-indigo-800 px-5 py-2.5 text-sm font-medium text-white hover:bg-indigo-900 disabled:opacity-60"
            >
              {analyzing ? 'Analyzing Meeting...' : 'Analyze with Groq'}
            </button>
          </div>
        </section>
      </form>
    </div>
  );
}
