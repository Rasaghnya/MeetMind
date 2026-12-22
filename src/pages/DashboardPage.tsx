import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Cell,
} from 'recharts';
import { ArrowRight, PlusSquare, Calendar } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import type { DashboardStats } from '../types';

export function DashboardPage() {
  const { calendarConnected, connectGoogleCalendar } = useAuth();
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [calError, setCalError] = useState<string | null>(null);

  const loadStats = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<DashboardStats>('/api/dashboard/stats');
      setStats(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load dashboard metrics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadStats();
  }, []);

  const handleConnectCalendar = async () => {
    setCalError(null);
    try {
      await connectGoogleCalendar();
    } catch (err) {
      setCalError(err instanceof Error ? err.message : 'Could not connect Google Calendar.');
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-8 w-64 animate-pulse rounded-lg bg-slate-200" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-24 animate-pulse rounded-xl border border-slate-200 bg-white" />
          ))}
        </div>
        <div className="h-72 animate-pulse rounded-xl border border-slate-200 bg-white" />
      </div>
    );
  }

  if (error || !stats) {
    return (
      <div className="rounded-xl border border-red-200 bg-white p-6">
        <h2 className="text-base font-semibold text-slate-900">Unable to load dashboard</h2>
        <p className="mt-1 text-sm text-red-700">{error || 'Unexpected error'}</p>
        <button
          type="button"
          onClick={() => void loadStats()}
          className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
        >
          Retry
        </button>
      </div>
    );
  }

  const classificationChart = [
    { name: 'Explicit', count: stats.decisions_explicit, fill: '#15803d' },
    { name: 'Inferred', count: stats.decisions_inferred, fill: '#b45309' },
    { name: 'AI Suggestions', count: stats.decisions_suggestions, fill: '#3730a3' },
    { name: 'Unresolved', count: stats.unresolved_points, fill: '#b91c1c' },
  ];

  const taskChart = [
    { name: 'Pending', count: stats.pending_tasks, fill: '#b45309' },
    { name: 'Completed', count: stats.completed_tasks, fill: '#15803d' },
    { name: 'No Owner', count: stats.missing_owners, fill: '#b91c1c' },
    { name: 'No Deadline', count: stats.missing_deadlines, fill: '#64748b' },
    { name: 'On Calendar', count: stats.synced_calendar_tasks, fill: '#3730a3' },
  ];

  const hasData = stats.total_meetings > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
            Meeting Intelligence Overview
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Track analyzed meetings, confirmed decisions, pending action items, and unresolved discussions.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {!calendarConnected ? (
            <button
              type="button"
              onClick={handleConnectCalendar}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
            >
              <Calendar className="h-3.5 w-3.5" />
              Connect Google Calendar
            </button>
          ) : (
            <Link
              to="/calendar"
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Calendar className="h-3.5 w-3.5 text-emerald-700" />
              View Upcoming Meetings
            </Link>
          )}
        </div>
      </div>

      {calError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">
          {calError}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Meetings analyzed</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {stats.analyzed_meetings}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">{stats.total_meetings} total saved</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Extracted tasks</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {stats.total_tasks}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {stats.synced_calendar_tasks} on calendar
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Pending action items</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-amber-700">
            {stats.pending_tasks}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">{stats.completed_tasks} completed</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Decisions identified</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-emerald-700">
            {stats.decisions_explicit}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {stats.decisions_inferred} inferred · {stats.decisions_suggestions} suggested
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Unresolved points</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-red-700">
            {stats.unresolved_points}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {stats.missing_owners} unassigned tasks
          </p>
        </div>
      </div>

      {!hasData ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-14 text-center">
          <h2 className="font-display text-lg font-semibold text-slate-900">
            No meetings analyzed yet
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-600">
            Paste a transcript, upload a TXT/PDF/DOCX document, or transcribe an audio recording to extract evidence-backed decisions, action items, owners, and deadlines.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/meetings/new"
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-800 px-5 py-2.5 text-sm font-medium text-white hover:bg-indigo-900"
            >
              <PlusSquare className="h-4 w-4" />
              Analyze First Meeting
            </Link>
            <Link
              to="/evaluation"
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Open Evaluation Dashboard
            </Link>
          </div>
        </div>
      ) : (
        <>
          {/* Analytics Charts */}
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-6">
              <h2 className="text-sm font-semibold text-slate-900">
                Decisions by Classification
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Separates explicitly confirmed commitments from inferred interpretations and AI suggestions.
              </p>
              <div className="mt-5 h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={classificationChart} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#475569' }} axisLine={{ stroke: '#cbd5e1' }} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={{ backgroundColor: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '8px', fontSize: '12px' }}
                    />
                    <Bar dataKey="count" radius={[6, 6, 0, 0]} maxBarSize={48}>
                      {classificationChart.map((entry) => (
                        <Cell key={entry.name} fill={entry.fill} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-6">
              <h2 className="text-sm font-semibold text-slate-900">
                Action Item Readiness &amp; Gaps
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Highlights missing owners, missing deadlines, completion progress, and calendar sync coverage.
              </p>
              <div className="mt-5 h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={taskChart} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} axisLine={{ stroke: '#cbd5e1' }} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={{ backgroundColor: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '8px', fontSize: '12px' }}
                    />
                    <Bar dataKey="count" radius={[6, 6, 0, 0]} maxBarSize={44}>
                      {taskChart.map((entry) => (
                        <Cell key={entry.name} fill={entry.fill} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Recent Meetings Table */}
          <div className="rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h2 className="text-sm font-semibold text-slate-900">Recent Analysis Reports</h2>
              <Link to="/history" className="inline-flex items-center gap-1 text-xs font-medium text-indigo-800 hover:underline">
                View all <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                    <th className="px-6 py-3">Meeting</th>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Decisions</th>
                    <th className="px-4 py-3 text-right">Tasks</th>
                    <th className="px-4 py-3 text-right">Unresolved</th>
                    <th className="px-6 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {stats.recent_meetings.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50">
                      <td className="px-6 py-3.5">
                        <Link to={m.status === 'analyzed' ? `/meetings/${m.id}/analysis` : `/meetings/${m.id}/transcript`} className="font-medium text-slate-900 hover:text-indigo-800">
                          {m.title}
                        </Link>
                        {m.summary && (
                          <p className="mt-0.5 max-w-md truncate text-xs text-slate-500">{m.summary}</p>
                        )}
                      </td>
                      <td className="px-4 py-3.5 font-mono text-xs tabular-nums text-slate-600">{m.meeting_date}</td>
                      <td className="px-4 py-3.5 text-xs">
                        <span className={m.status === 'analyzed' ? 'font-medium text-emerald-700' : m.status === 'error' ? 'font-medium text-red-700' : 'text-amber-700'}>
                          {m.status === 'analyzed' ? 'Analyzed' : m.status === 'error' ? 'Needs retry' : m.status === 'processing' ? 'Processing' : 'Draft'}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-slate-700">{m.decisions_count}</td>
                      <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-slate-700">{m.action_items_count}</td>
                      <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-slate-700">{m.unresolved_count}</td>
                      <td className="px-6 py-3.5 text-right text-xs">
                        <div className="inline-flex items-center gap-3">
                          <Link to={`/meetings/${m.id}/transcript`} className="text-slate-600 hover:text-slate-900">
                            Transcript
                          </Link>
                          <Link to={`/meetings/${m.id}/analysis`} className="font-medium text-indigo-800 hover:underline">
                            Report
                          </Link>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
