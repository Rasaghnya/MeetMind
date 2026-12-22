import type { Classification, ReviewStatus, ActionStatus, Priority } from '../types';

export function classificationMeta(c: Classification): { label: string; colorClass: string } {
  switch (c) {
    case 'explicit':
      return { label: 'Explicit decision', colorClass: 'text-emerald-700' };
    case 'inferred':
      return { label: 'Inferred interpretation', colorClass: 'text-amber-700' };
    case 'ai_suggestion':
      return { label: 'AI suggestion', colorClass: 'text-indigo-700' };
    case 'unresolved':
      return { label: 'Unresolved', colorClass: 'text-red-700' };
    default:
      return { label: String(c), colorClass: 'text-slate-600' };
  }
}

export function reviewStatusMeta(s: ReviewStatus): { label: string; colorClass: string } {
  switch (s) {
    case 'confirmed':
      return { label: 'User confirmed', colorClass: 'text-emerald-700' };
    case 'rejected':
      return { label: 'Rejected', colorClass: 'text-red-700' };
    default:
      return { label: 'Needs review', colorClass: 'text-amber-700' };
  }
}

export function actionStatusMeta(s: ActionStatus): { label: string; colorClass: string } {
  switch (s) {
    case 'completed':
      return { label: 'Completed', colorClass: 'text-emerald-700' };
    case 'in_progress':
      return { label: 'In progress', colorClass: 'text-indigo-700' };
    case 'rejected':
      return { label: 'Rejected', colorClass: 'text-red-700' };
    default:
      return { label: 'Pending', colorClass: 'text-amber-700' };
  }
}

export function priorityMeta(p: Priority): { label: string; colorClass: string } {
  switch (p) {
    case 'high':
      return { label: 'High priority', colorClass: 'text-red-700' };
    case 'low':
      return { label: 'Low priority', colorClass: 'text-slate-500' };
    default:
      return { label: 'Normal', colorClass: 'text-slate-700' };
  }
}

export function formatReminderLabel(minutes: number): string {
  if (minutes === 0) return 'At deadline time';
  if (minutes < 60) return `${minutes} min before`;
  if (minutes === 60) return '1 hour before';
  if (minutes < 1440) return `${Math.round(minutes / 60)} hours before`;
  const days = Math.round(minutes / 1440);
  return `${days} day${days === 1 ? '' : 's'} before`;
}
