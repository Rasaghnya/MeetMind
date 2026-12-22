import { Loader2, CheckCircle2, AlertCircle } from 'lucide-react';
import type { StreamEvent } from '../types';

interface LiveStreamPanelProps {
  events: StreamEvent[];
  active: boolean;
  title?: string;
}

export function LiveStreamPanel({ events, active, title = 'Live Processing Updates' }: LiveStreamPanelProps) {
  if (!active && events.length === 0) return null;

  const latest = events[0];
  const progress = typeof latest?.progress === 'number' ? latest.progress : active ? 12 : 100;
  const hasError = latest?.type.endsWith(':error');
  const isDone = latest?.type.endsWith(':completed');

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          {hasError ? (
            <AlertCircle className="h-4 w-4 shrink-0 text-red-700" />
          ) : isDone && !active ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
          ) : (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-indigo-700" />
          )}
          <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        </div>
        <span className="font-mono text-xs tabular-nums text-slate-500">
          {progress}%
        </span>
      </div>

      <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
        <div
          className={`h-full transition-all duration-300 ${
            hasError ? 'bg-red-700' : isDone && !active ? 'bg-emerald-700' : 'bg-indigo-700'
          }`}
          style={{ width: `${Math.min(100, Math.max(4, progress))}%` }}
        />
      </div>

      {latest?.message && (
        <p className={`mt-2.5 text-sm ${hasError ? 'text-red-700' : 'text-slate-700'}`}>
          {latest.message}
        </p>
      )}

      {events.length > 1 && (
        <div className="mt-3 max-h-36 overflow-y-auto border-t border-slate-100 pt-2.5">
          <ul className="space-y-1.5">
            {events.slice(0, 6).map((ev, idx) => (
              <li key={`${ev.timestamp}-${idx}`} className="flex items-baseline justify-between gap-4 text-xs">
                <span className={ev.type.endsWith(':error') ? 'text-red-700' : 'text-slate-600'}>
                  {ev.message || ev.type}
                </span>
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-400">
                  {new Date(ev.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
