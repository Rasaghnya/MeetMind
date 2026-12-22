const GOOGLE_CALENDAR_BASE = 'https://www.googleapis.com/calendar/v3';
const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';

export interface GoogleUserProfile {
  email: string;
  name: string;
  picture?: string;
}

export interface CalendarMeetingEvent {
  id: string;
  summary: string;
  description: string;
  start: string;
  end: string;
  is_all_day: boolean;
  html_link: string;
  location: string | null;
  attendees: { email: string; displayName: string | null; responseStatus: string | null }[];
  meeting_link: string | null;
}

export async function verifyGoogleAccessToken(accessToken: string): Promise<GoogleUserProfile> {
  const res = await fetch(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error('Google access token could not be verified. Please sign in again.');
  }
  const data = (await res.json()) as Record<string, unknown>;
  const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
  if (!email) {
    throw new Error('Google account did not return a verified email address.');
  }
  return {
    email,
    name: typeof data.name === 'string' && data.name.trim() ? data.name.trim() : email.split('@')[0],
    picture: typeof data.picture === 'string' ? data.picture : undefined,
  };
}

export async function fetchUpcomingCalendarEvents(
  accessToken: string,
  options?: { maxResults?: number; daysAhead?: number }
): Promise<CalendarMeetingEvent[]> {
  const maxResults = Math.min(Math.max(options?.maxResults ?? 25, 1), 100);
  const daysAhead = Math.min(Math.max(options?.daysAhead ?? 30, 1), 180);

  const timeMin = new Date().toISOString();
  const timeMax = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000).toISOString();

  const url = new URL(`${GOOGLE_CALENDAR_BASE}/calendars/primary/events`);
  url.searchParams.set('timeMin', timeMin);
  url.searchParams.set('timeMax', timeMax);
  url.searchParams.set('singleEvents', 'true');
  url.searchParams.set('orderBy', 'startTime');
  url.searchParams.set('maxResults', String(maxResults));

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (res.status === 401 || res.status === 403) {
    const errBody = await res.json().catch(() => ({})) as { error?: { message?: string } };
    const e = new Error(errBody?.error?.message || 'Google Calendar access expired or permission was denied. Please reconnect your calendar.');
    (e as Error & { status?: number }).status = res.status;
    throw e;
  }

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({})) as { error?: { message?: string } };
    throw new Error(errBody?.error?.message || `Google Calendar API returned HTTP ${res.status}.`);
  }

  const data = (await res.json()) as { items?: Record<string, unknown>[] };
  const items = Array.isArray(data.items) ? data.items : [];

  return items.map((ev) => {
    const startObj = (ev.start || {}) as { dateTime?: string; date?: string };
    const endObj = (ev.end || {}) as { dateTime?: string; date?: string };
    const rawAttendees = Array.isArray(ev.attendees) ? ev.attendees : [];
    const hangout = typeof ev.hangoutLink === 'string' ? ev.hangoutLink : null;

    return {
      id: String(ev.id || ''),
      summary: String(ev.summary || '(No title)'),
      description: String(ev.description || ''),
      start: String(startObj.dateTime || startObj.date || ''),
      end: String(endObj.dateTime || endObj.date || ''),
      is_all_day: Boolean(!startObj.dateTime && startObj.date),
      html_link: String(ev.htmlLink || ''),
      location: typeof ev.location === 'string' ? ev.location : null,
      attendees: rawAttendees.map((a) => {
        const att = a as Record<string, unknown>;
        return {
          email: String(att.email || ''),
          displayName: typeof att.displayName === 'string' ? att.displayName : null,
          responseStatus: typeof att.responseStatus === 'string' ? att.responseStatus : null,
        };
      }),
      meeting_link: hangout,
    };
  });
}

function parseDeadlineToCalendarBounds(deadlineText: string | null | undefined, meetingDate?: string): {
  isAllDay: boolean;
  start: { date?: string; dateTime?: string; timeZone?: string };
  end: { date?: string; dateTime?: string; timeZone?: string };
  parsedLabel: string;
} {
  const raw = String(deadlineText || '').trim();

  // Check ISO date YYYY-MM-DD anywhere inside the string (e.g. "Friday (2026-12-25)")
  const isoMatch = raw.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch) {
    const d = isoMatch[1];
    const nextDay = new Date(`${d}T00:00:00Z`);
    if (!Number.isNaN(nextDay.getTime())) {
      nextDay.setUTCDate(nextDay.getUTCDate() + 1);
      const endDate = nextDay.toISOString().slice(0, 10);
      return {
        isAllDay: true,
        start: { date: d },
        end: { date: endDate },
        parsedLabel: d,
      };
    }
  }

  // Try native Date parse for explicit dates like "Dec 28, 2026"
  if (raw && !/^(not specified|none|tbd)$/i.test(raw)) {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime()) && parsed.getFullYear() >= 2024) {
      const startIsoDate = parsed.toISOString().slice(0, 10);
      const endObj = new Date(`${startIsoDate}T00:00:00Z`);
      endObj.setUTCDate(endObj.getUTCDate() + 1);
      return {
        isAllDay: true,
        start: { date: startIsoDate },
        end: { date: endObj.toISOString().slice(0, 10) },
        parsedLabel: startIsoDate,
      };
    }
  }

  // Fallback for relative or unspecified deadlines: schedule 9:00–9:30 AM local UTC on the day after meeting (or tomorrow)
  const base = meetingDate && /^\d{4}-\d{2}-\d{2}$/.test(meetingDate)
    ? new Date(`${meetingDate}T09:00:00Z`)
    : new Date();
  if (Number.isNaN(base.getTime()) || base.getTime() < Date.now() - 24 * 60 * 60 * 1000) {
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    tomorrow.setUTCHours(9, 0, 0, 0);
    const end = new Date(tomorrow.getTime() + 30 * 60 * 1000);
    return {
      isAllDay: false,
      start: { dateTime: tomorrow.toISOString() },
      end: { dateTime: end.toISOString() },
      parsedLabel: tomorrow.toISOString().slice(0, 10),
    };
  }
  base.setUTCHours(9, 0, 0, 0);
  base.setUTCDate(base.getUTCDate() + 1);
  const end = new Date(base.getTime() + 30 * 60 * 1000);
  return {
    isAllDay: false,
    start: { dateTime: base.toISOString() },
    end: { dateTime: end.toISOString() },
    parsedLabel: base.toISOString().slice(0, 10),
  };
}

export interface PushActionItemEventParams {
  taskCode: string;
  title: string;
  description: string;
  owner: string | null;
  deadline: string | null;
  priority: string;
  meetingTitle: string;
  meetingDate: string;
  evidenceQuote: string | null;
  reminderMinutes: number;
  existingEventId?: string | null;
  explicitDateOverride?: string | null;
  explicitTimeOverride?: string | null;
}

export async function upsertActionItemCalendarEvent(
  accessToken: string,
  params: PushActionItemEventParams
): Promise<{ id: string; htmlLink: string; startSummary: string }> {
  const safeReminder = Math.min(Math.max(Math.round(params.reminderMinutes), 0), 40320);

  let bounds = parseDeadlineToCalendarBounds(
    params.explicitDateOverride || params.deadline,
    params.meetingDate
  );

  if (params.explicitDateOverride && /^\d{4}-\d{2}-\d{2}$/.test(params.explicitDateOverride)) {
    if (params.explicitTimeOverride && /^\d{2}:\d{2}$/.test(params.explicitTimeOverride)) {
      const startDt = new Date(`${params.explicitDateOverride}T${params.explicitTimeOverride}:00Z`);
      if (!Number.isNaN(startDt.getTime())) {
        const endDt = new Date(startDt.getTime() + 30 * 60 * 1000);
        bounds = {
          isAllDay: false,
          start: { dateTime: startDt.toISOString() },
          end: { dateTime: endDt.toISOString() },
          parsedLabel: `${params.explicitDateOverride} ${params.explicitTimeOverride} UTC`,
        };
      }
    }
  }

  const descriptionLines = [
    `MeetMind Action Item: ${params.taskCode}`,
    `Meeting: ${params.meetingTitle} (${params.meetingDate})`,
    `Owner: ${params.owner || 'Unassigned'}`,
    `Priority: ${params.priority}`,
    `Transcript Deadline: ${params.deadline || 'Not specified'}`,
    '',
    params.description,
  ];
  if (params.evidenceQuote) {
    descriptionLines.push('', `Supporting Evidence: "${params.evidenceQuote}"`);
  }

  const eventPayload = {
    summary: `[Action Item] ${params.title}`,
    description: descriptionLines.join('\n'),
    start: bounds.start,
    end: bounds.end,
    reminders: {
      useDefault: false,
      overrides: [
        { method: 'popup', minutes: safeReminder },
        ...(safeReminder >= 60 ? [{ method: 'email', minutes: safeReminder }] : []),
      ],
    },
  };

  const targetUrl = params.existingEventId
    ? `${GOOGLE_CALENDAR_BASE}/calendars/primary/events/${encodeURIComponent(params.existingEventId)}`
    : `${GOOGLE_CALENDAR_BASE}/calendars/primary/events`;

  const res = await fetch(targetUrl, {
    method: params.existingEventId ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(eventPayload),
  });

  if (res.status === 401 || res.status === 403) {
    const errBody = await res.json().catch(() => ({})) as { error?: { message?: string } };
    const e = new Error(errBody?.error?.message || 'Google Calendar permission expired. Please reconnect your calendar.');
    (e as Error & { status?: number }).status = res.status;
    throw e;
  }

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({})) as { error?: { message?: string } };
    throw new Error(errBody?.error?.message || `Failed to save calendar event (HTTP ${res.status}).`);
  }

  const saved = (await res.json()) as { id?: string; htmlLink?: string };
  return {
    id: String(saved.id || ''),
    htmlLink: String(saved.htmlLink || ''),
    startSummary: bounds.parsedLabel,
  };
}

export async function deleteActionItemCalendarEvent(
  accessToken: string,
  eventId: string
): Promise<void> {
  const res = await fetch(
    `${GOOGLE_CALENDAR_BASE}/calendars/primary/events/${encodeURIComponent(eventId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (res.status === 404 || res.status === 410) {
    return;
  }
  if (res.status === 401 || res.status === 403) {
    const e = new Error('Google Calendar permission expired. Please reconnect your calendar.');
    (e as Error & { status?: number }).status = res.status;
    throw e;
  }
  if (!res.ok) {
    throw new Error(`Failed to remove calendar event (HTTP ${res.status}).`);
  }
}
