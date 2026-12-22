import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { FullMeeting } from '../types';
import { getGoogleAccessToken } from './firebaseAuth';

// Strictly in-memory MeetMind session token (never stored in localStorage/sessionStorage)
let sessionToken: string | null = null;

export function setSessionToken(token: string | null): void {
  sessionToken = token;
}

export function getSessionToken(): string | null {
  return sessionToken;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiRequest<T = unknown>(
  url: string,
  options: RequestInit & { includeCalendarToken?: boolean } = {}
): Promise<T> {
  const { includeCalendarToken, headers, body, ...rest } = options;
  const finalHeaders = new Headers(headers);

  if (sessionToken && !finalHeaders.has('Authorization')) {
    finalHeaders.set('Authorization', `Bearer ${sessionToken}`);
  }
  if (!finalHeaders.has('X-Requested-With')) {
    finalHeaders.set('X-Requested-With', 'MeetMind');
  }
  if (includeCalendarToken) {
    const gToken = getGoogleAccessToken();
    if (gToken) {
      finalHeaders.set('X-Google-Calendar-Token', gToken);
    }
  }
  if (body && !(body instanceof FormData) && !finalHeaders.has('Content-Type')) {
    finalHeaders.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...rest,
    credentials: 'include',
    headers: finalHeaders,
    body,
  });

  if (!res.ok) {
    let errMsg = `Request failed (${res.status})`;
    try {
      const json = (await res.json()) as { error?: string };
      if (json?.error) errMsg = json.error;
    } catch {
      // ignore non-json error bodies
    }
    throw new ApiError(errMsg, res.status);
  }

  return (await res.json()) as T;
}

export async function downloadAuthenticatedFile(url: string, fallbackFilename: string): Promise<void> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'MeetMind',
  };
  if (sessionToken) {
    headers.Authorization = `Bearer ${sessionToken}`;
  }
  const res = await fetch(url, { headers, credentials: 'include' });
  if (!res.ok) {
    throw new ApiError('Failed to export file.', res.status);
  }
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1] || fallbackFilename;

  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objectUrl);
}

export function exportMeetingReportPdf(meeting: FullMeeting): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const marginX = 40;
  let cursorY = 48;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(15, 23, 42);
  doc.text('MeetMind Meeting Analysis Report', marginX, cursorY);
  cursorY += 22;

  doc.setFontSize(13);
  doc.setTextColor(55, 48, 163);
  doc.text(meeting.title, marginX, cursorY);
  cursorY += 18;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Date: ${meeting.meeting_date}   |   Participants: ${meeting.participants.length > 0 ? meeting.participants.join(', ') : 'Not listed'}   |   Report Version: ${meeting.report?.version ?? 1}`,
    marginX,
    cursorY,
    { maxWidth: 515 }
  );
  cursorY += 26;

  // Executive Summary
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('Executive Summary', marginX, cursorY);
  cursorY += 14;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(51, 65, 85);
  const summaryLines = doc.splitTextToSize(meeting.report?.summary || 'No summary generated.', 515);
  doc.text(summaryLines, marginX, cursorY);
  cursorY += summaryLines.length * 13 + 12;

  // Key Topics
  if (meeting.report && meeting.report.topics.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text('Key Discussion Topics', marginX, cursorY);
    cursorY += 14;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(51, 65, 85);
    const topicLines = doc.splitTextToSize(meeting.report.topics.map((t) => `• ${t}`).join('\n'), 515);
    doc.text(topicLines, marginX, cursorY);
    cursorY += topicLines.length * 13 + 12;
  }

  // Confirmed & Inferred Decisions Table
  const visibleDecisions = meeting.decisions.filter((d) => d.review_status !== 'rejected');
  if (visibleDecisions.length > 0) {
    autoTable(doc, {
      startY: cursorY,
      head: [['Decision / Interpretation', 'Class', 'Review', 'Conf.', 'Evidence / Line']],
      body: visibleDecisions.map((d) => [
        d.description,
        d.classification.replace('_', ' '),
        d.review_status,
        `${Math.round(d.confidence * 100)}%`,
        `${d.evidence_line ? `L${d.evidence_line}` : ''}${d.speaker ? ` · ${d.speaker}` : ''}${d.evidence_quote ? `\n"${d.evidence_quote}"` : ''}`.trim() || '—',
      ]),
      styles: { fontSize: 8.2, cellPadding: 5, textColor: [30, 41, 59] },
      headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255] },
      margin: { left: marginX, right: marginX },
    });
    cursorY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY + 40;
    cursorY += 18;
  }

  // Action Items Table
  const visibleActions = meeting.action_items.filter((a) => a.review_status !== 'rejected' && a.status !== 'rejected');
  if (visibleActions.length > 0) {
    autoTable(doc, {
      startY: cursorY,
      head: [['ID', 'Task', 'Owner', 'Deadline', 'Priority', 'Status', 'Evidence']],
      body: visibleActions.map((a) => [
        a.task_code,
        `${a.title}\n${a.description}`,
        a.owner || 'Unassigned',
        a.deadline || 'Not specified',
        a.priority,
        `${a.status} / ${a.review_status}`,
        `${a.evidence_line ? `L${a.evidence_line}` : ''} ${a.evidence_quote ? `"${a.evidence_quote}"` : ''}`.trim() || '—',
      ]),
      styles: { fontSize: 8, cellPadding: 4.5, textColor: [30, 41, 59] },
      headStyles: { fillColor: [55, 48, 163], textColor: [255, 255, 255] },
      margin: { left: marginX, right: marginX },
    });
    cursorY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY + 40;
    cursorY += 18;
  }

  // Unresolved Points & Risks
  if (meeting.unresolved_points.length > 0) {
    autoTable(doc, {
      startY: cursorY,
      head: [['Unresolved Discussion Point', 'Status', 'Resolution Note / Context']],
      body: meeting.unresolved_points.map((u) => [
        u.description,
        u.is_resolved ? 'Resolved' : 'Open',
        u.is_resolved && u.resolution_note ? u.resolution_note : u.context || u.evidence_quote || '—',
      ]),
      styles: { fontSize: 8.2, cellPadding: 5, textColor: [30, 41, 59] },
      headStyles: { fillColor: [180, 83, 9], textColor: [255, 255, 255] },
      margin: { left: marginX, right: marginX },
    });
    cursorY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY + 40;
    cursorY += 18;
  }

  if (meeting.report && (meeting.report.risks.length > 0 || meeting.report.follow_up_questions.length > 0)) {
    if (cursorY > 720) {
      doc.addPage();
      cursorY = 48;
    }
    if (meeting.report.risks.length > 0) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.setTextColor(15, 23, 42);
      doc.text('Risks and Blockers', marginX, cursorY);
      cursorY += 14;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      const rLines = doc.splitTextToSize(meeting.report.risks.map((r) => `• ${r}`).join('\n'), 515);
      doc.text(rLines, marginX, cursorY);
      cursorY += rLines.length * 12 + 12;
    }
    if (meeting.report.follow_up_questions.length > 0) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.setTextColor(15, 23, 42);
      doc.text('Questions Requiring Follow-Up', marginX, cursorY);
      cursorY += 14;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      const qLines = doc.splitTextToSize(meeting.report.follow_up_questions.map((q) => `• ${q}`).join('\n'), 515);
      doc.text(qLines, marginX, cursorY);
    }
  }

  const slug = meeting.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'meeting';
  doc.save(`meetmind-${slug}.pdf`);
}
