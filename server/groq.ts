const GROQ_API_BASE = 'https://api.groq.com/openai/v1';

export const ANALYSIS_MODEL = process.env.GROQ_MODEL?.trim() || 'openai/gpt-oss-120b';
export const TRANSCRIBE_MODEL = process.env.GROQ_TRANSCRIBE_MODEL?.trim() || 'whisper-large-v3-turbo';
const DEFAULT_MAX_COMPLETION_TOKENS = 16384;

export function getMaxCompletionTokens(): number {
  const raw = process.env.GROQ_MAX_COMPLETION_TOKENS?.trim();
  if (!raw) return DEFAULT_MAX_COMPLETION_TOKENS;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_MAX_COMPLETION_TOKENS;
  return parsed;
}

export interface AnalyzedDecision {
  description: string;
  classification: 'explicit' | 'inferred' | 'ai_suggestion' | 'unresolved';
  confidence: number;
  speaker: string | null;
  evidence: string;
  timestamp: string | null;
}

export interface AnalyzedActionItem {
  title: string;
  description: string;
  owner: string | null;
  deadline: string | null;
  priority: 'high' | 'normal' | 'low';
  classification: 'explicit' | 'inferred' | 'ai_suggestion';
  confidence: number;
  speaker: string | null;
  evidence: string;
  timestamp: string | null;
}

export interface AnalyzedUnresolvedPoint {
  description: string;
  context: string;
  confidence: number;
  speaker: string | null;
  evidence: string;
  timestamp: string | null;
}

export interface StructuredMeetingAnalysis {
  summary: string;
  topics: string[];
  decisions: AnalyzedDecision[];
  action_items: AnalyzedActionItem[];
  unresolved_points: AnalyzedUnresolvedPoint[];
  risks: string[];
  follow_up_questions: string[];
}

// Strict JSON Schema compliant with Groq Structured Outputs (additionalProperties: false, all keys required)
const ANALYSIS_JSON_SCHEMA = {
  type: 'object',
  properties: {
    summary: {
      type: 'string',
      description: 'Concise executive summary grounded strictly in the meeting transcript.',
    },
    topics: {
      type: 'array',
      items: { type: 'string' },
      description: 'Key discussion topics covered in the meeting.',
    },
    decisions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          description: { type: 'string' },
          classification: {
            type: 'string',
            enum: ['explicit', 'inferred', 'ai_suggestion', 'unresolved'],
          },
          confidence: { type: 'number' },
          speaker: { type: ['string', 'null'] },
          evidence: { type: 'string' },
          timestamp: { type: ['string', 'null'] },
        },
        required: ['description', 'classification', 'confidence', 'speaker', 'evidence', 'timestamp'],
        additionalProperties: false,
      },
    },
    action_items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          description: { type: 'string' },
          owner: { type: ['string', 'null'] },
          deadline: { type: ['string', 'null'] },
          priority: { type: 'string', enum: ['high', 'normal', 'low'] },
          classification: { type: 'string', enum: ['explicit', 'inferred', 'ai_suggestion'] },
          confidence: { type: 'number' },
          speaker: { type: ['string', 'null'] },
          evidence: { type: 'string' },
          timestamp: { type: ['string', 'null'] },
        },
        required: [
          'title',
          'description',
          'owner',
          'deadline',
          'priority',
          'classification',
          'confidence',
          'speaker',
          'evidence',
          'timestamp',
        ],
        additionalProperties: false,
      },
    },
    unresolved_points: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          description: { type: 'string' },
          context: { type: 'string' },
          confidence: { type: 'number' },
          speaker: { type: ['string', 'null'] },
          evidence: { type: 'string' },
          timestamp: { type: ['string', 'null'] },
        },
        required: ['description', 'context', 'confidence', 'speaker', 'evidence', 'timestamp'],
        additionalProperties: false,
      },
    },
    risks: {
      type: 'array',
      items: { type: 'string' },
      description: 'Potential risks and blockers raised during the meeting.',
    },
    follow_up_questions: {
      type: 'array',
      items: { type: 'string' },
      description: 'Open questions requiring follow-up after the meeting.',
    },
  },
  required: [
    'summary',
    'topics',
    'decisions',
    'action_items',
    'unresolved_points',
    'risks',
    'follow_up_questions',
  ],
  additionalProperties: false,
};

function getGroqApiKey(): string {
  const key = process.env.GROQ_API_KEY?.trim();
  if (!key) {
    throw new Error(
      'GROQ_API_KEY is not configured on the server. Add GROQ_API_KEY in the Secrets panel (or environment variables) and restart the server.'
    );
  }
  return key;
}

function clampConfidence(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0.7;
  if (num > 1 && num <= 100) return Math.round((num / 100) * 100) / 100;
  return Math.max(0.05, Math.min(1, Math.round(num * 100) / 100));
}

function cleanNullableString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  if (!s || /^(null|none|n\/a|unknown|unassigned|not specified)$/i.test(s)) return null;
  return s;
}

function validateAndSanitizeAnalysis(raw: unknown, includeAiSuggestions: boolean): StructuredMeetingAnalysis {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Groq returned an invalid or empty analysis object.');
  }
  const obj = raw as Record<string, unknown>;

  const summary = typeof obj.summary === 'string' && obj.summary.trim()
    ? obj.summary.trim()
    : 'Meeting analyzed successfully.';

  const topics = Array.isArray(obj.topics)
    ? obj.topics.map((t) => String(t || '').trim()).filter(Boolean).slice(0, 20)
    : [];

  const validDecisionClasses = new Set(['explicit', 'inferred', 'ai_suggestion', 'unresolved']);
  const decisions: AnalyzedDecision[] = Array.isArray(obj.decisions)
    ? obj.decisions
        .map((item) => {
          if (!item || typeof item !== 'object') return null;
          const d = item as Record<string, unknown>;
          const description = String(d.description || '').trim();
          const evidence = String(d.evidence || '').trim();
          if (!description) return null;
          const rawClass = String(d.classification || 'inferred').toLowerCase();
          const classification = (validDecisionClasses.has(rawClass) ? rawClass : 'inferred') as AnalyzedDecision['classification'];
          if (!includeAiSuggestions && classification === 'ai_suggestion') return null;
          return {
            description,
            classification,
            confidence: clampConfidence(d.confidence),
            speaker: cleanNullableString(d.speaker),
            evidence,
            timestamp: cleanNullableString(d.timestamp),
          };
        })
        .filter((x): x is AnalyzedDecision => x !== null)
    : [];

  const validPriorities = new Set(['high', 'normal', 'low']);
  const validActionClasses = new Set(['explicit', 'inferred', 'ai_suggestion']);
  const action_items: AnalyzedActionItem[] = Array.isArray(obj.action_items)
    ? obj.action_items
        .map((item) => {
          if (!item || typeof item !== 'object') return null;
          const a = item as Record<string, unknown>;
          const title = String(a.title || '').trim();
          const description = String(a.description || '').trim();
          if (!title && !description) return null;
          const rawPriority = String(a.priority || 'normal').toLowerCase();
          const priority = (validPriorities.has(rawPriority) ? rawPriority : 'normal') as AnalyzedActionItem['priority'];
          const rawClass = String(a.classification || 'explicit').toLowerCase();
          const classification = (validActionClasses.has(rawClass) ? rawClass : 'inferred') as AnalyzedActionItem['classification'];
          if (!includeAiSuggestions && classification === 'ai_suggestion') return null;
          return {
            title: title || description.slice(0, 80),
            description: description || title,
            owner: cleanNullableString(a.owner),
            deadline: cleanNullableString(a.deadline),
            priority,
            classification,
            confidence: clampConfidence(a.confidence),
            speaker: cleanNullableString(a.speaker),
            evidence: String(a.evidence || '').trim(),
            timestamp: cleanNullableString(a.timestamp),
          };
        })
        .filter((x): x is AnalyzedActionItem => x !== null)
    : [];

  const unresolved_points: AnalyzedUnresolvedPoint[] = Array.isArray(obj.unresolved_points)
    ? obj.unresolved_points
        .map((item) => {
          if (!item || typeof item !== 'object') return null;
          const u = item as Record<string, unknown>;
          const description = String(u.description || '').trim();
          if (!description) return null;
          return {
            description,
            context: String(u.context || '').trim(),
            confidence: clampConfidence(u.confidence),
            speaker: cleanNullableString(u.speaker),
            evidence: String(u.evidence || '').trim(),
            timestamp: cleanNullableString(u.timestamp),
          };
        })
        .filter((x): x is AnalyzedUnresolvedPoint => x !== null)
    : [];

  const risks = Array.isArray(obj.risks)
    ? obj.risks.map((r) => String(r || '').trim()).filter(Boolean).slice(0, 20)
    : [];

  const follow_up_questions = Array.isArray(obj.follow_up_questions)
    ? obj.follow_up_questions.map((q) => String(q || '').trim()).filter(Boolean).slice(0, 20)
    : [];

  return {
    summary,
    topics,
    decisions,
    action_items,
    unresolved_points,
    risks,
    follow_up_questions,
  };
}

function extractJsonText(outputText: string): string {
  const trimmed = outputText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  return trimmed;
}

function formatGroqError(status: number, bodyText: string): string {
  let detail = '';
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: string } };
    detail = parsed?.error?.message || '';
  } catch {
    detail = bodyText.slice(0, 240);
  }
  if (status === 401) {
    return 'Groq API authentication failed (401). Please verify GROQ_API_KEY in your Secrets configuration.';
  }
  if (status === 429) {
    return detail || 'Groq API rate limit reached (429). Please wait a moment and try again.';
  }
  if (status === 413) {
    return detail || 'Request payload exceeds Groq API size limits. Try a shorter transcript or smaller audio file.';
  }
  return detail || `Groq API request failed (HTTP ${status}).`;
}

function isReasoningModel(model: string): boolean {
  return model.startsWith('openai/gpt-oss-');
}

export async function analyzeTranscriptWithGroq(options: {
  title: string;
  meetingDate: string;
  participants: string[];
  transcriptText: string;
  thinkingLevel?: 'low' | 'medium' | 'high';
  includeAiSuggestions?: boolean;
}): Promise<StructuredMeetingAnalysis> {
  const apiKey = getGroqApiKey();
  const maxCompletionTokens = getMaxCompletionTokens();
  // Default meeting analysis to "low" reasoning (including when user/default is "medium")
  // so chain-of-thought tokens do not exhaust the JSON output budget.
  let reasoningEffort: 'low' | 'medium' | 'high' =
    options.thinkingLevel === 'high' ? 'high' : 'low';
  const includeAiSuggestions = options.includeAiSuggestions !== false;

  const systemInstruction = `You are MeetMind, a rigorous meeting conversation intelligence analyst.
Your job is to convert a meeting transcript into strictly evidence-backed, structured JSON.

CRITICAL GROUNDING RULES:
1. Read conversational context carefully — do not rely on keyword matching.
2. NEVER invent names, owners, dates, deadlines, timestamps, or commitments.
   - If an action item has no explicitly stated owner, set "owner": null.
   - If an action item has no explicitly stated deadline, set "deadline": null.
   - If a speaker is not explicitly named on the evidence line, set "speaker": null.
   - If a timestamp does not appear in the transcript for that line, set "timestamp": null.
3. For every decision, action item, and unresolved point, copy the EXACT verbatim supporting sentence/snippet from the transcript into "evidence".
4. STRICT CLASSIFICATION RULES:
   - "explicit": Directly confirmed or agreed upon by meeting participants (e.g., "Agreed, let's ship Friday", "Okay, I'll take that").
   - "inferred": Implied or directional from context, NOT explicitly approved by participants.
   - "ai_suggestion": A helpful recommendation proposed by you based on gaps/risks, NOT agreed upon in the transcript.${includeAiSuggestions ? '' : ' Do NOT emit ai_suggestion items.'}
   - "unresolved": A decision topic where participants disagreed, deferred, or reached no final conclusion.
5. Never classify an inferred interpretation or AI suggestion as "explicit".
6. Keep confidence scores calibrated between 0.1 and 0.99 reflecting genuine certainty from the transcript text.
7. If a deadline is given relative to the meeting date (e.g. "next Friday" when meeting date is ${options.meetingDate}), preserve the explicit phrasing AND optionally add the ISO date YYYY-MM-DD in parentheses ONLY if unambiguous.
8. Return ONLY a single valid JSON object with keys: summary, topics, decisions, action_items, unresolved_points, risks, follow_up_questions.`;

  const prompt = `Meeting Title: ${options.title}
Meeting Date: ${options.meetingDate}
Listed Participants: ${options.participants.length > 0 ? options.participants.join(', ') : 'None provided'}

TRANSCRIPT:
"""
${options.transcriptText}
"""

Analyze this transcript thoroughly and return structured JSON matching the required schema.`;

  let useStrictSchema = true;
  let useReasoningParams = isReasoningModel(ANALYSIS_MODEL);

  const maxAttempts = 3;
  let lastErr: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const requestBody: Record<string, unknown> = {
        model: ANALYSIS_MODEL,
        temperature: 0.1,
        max_completion_tokens: maxCompletionTokens,
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: prompt },
        ],
        response_format: useStrictSchema
          ? {
              type: 'json_schema',
              json_schema: {
                name: 'meeting_analysis',
                strict: true,
                schema: ANALYSIS_JSON_SCHEMA,
              },
            }
          : { type: 'json_object' },
      };

      if (useReasoningParams) {
        requestBody.reasoning_effort = reasoningEffort;
        requestBody.reasoning_format = 'parsed';
      }

      const res = await fetch(`${GROQ_API_BASE}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(requestBody),
      });

      if (!res.ok) {
        const bodyText = await res.text();
        if (attempt < maxAttempts) {
          const isBudgetOrGenerationFailure =
            /max_completion_tokens|failed_generation|json_validate_failed|length limit|output limit/i.test(bodyText);
          if (isBudgetOrGenerationFailure && useReasoningParams && reasoningEffort !== 'low') {
            reasoningEffort = 'low';
            continue;
          }
          // Gracefully downgrade if a custom GROQ_MODEL doesn't support strict json_schema or reasoning params
          if (res.status === 400) {
            let downgraded = false;
            if (useStrictSchema && /json_schema|response_format|strict|structured/i.test(bodyText)) {
              useStrictSchema = false;
              downgraded = true;
            }
            if (useReasoningParams && /reasoning_effort|reasoning_format|reasoning/i.test(bodyText)) {
              useReasoningParams = false;
              downgraded = true;
            }
            if (downgraded) {
              continue;
            }
          }
        }
        throw new Error(formatGroqError(res.status, bodyText));
      }

      const data = (await res.json()) as {
        choices?: Array<{ finish_reason?: string | null; message?: { content?: string | null } }>;
      };
      const finishReason = data?.choices?.[0]?.finish_reason;
      const rawText = data?.choices?.[0]?.message?.content;
      if (finishReason === 'length' && attempt < maxAttempts && useReasoningParams && reasoningEffort !== 'low') {
        reasoningEffort = 'low';
        continue;
      }
      if (!rawText || !rawText.trim()) {
        if (finishReason === 'length' && attempt < maxAttempts && useReasoningParams) {
          reasoningEffort = 'low';
          continue;
        }
        throw new Error('Groq returned an empty response for this meeting analysis.');
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(extractJsonText(rawText));
      } catch {
        throw new Error('Groq returned malformed JSON that could not be validated. Please try again.');
      }

      return validateAndSanitizeAnalysis(parsed, includeAiSuggestions);
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (attempt < maxAttempts && /malformed|empty|503|502|500|429|timeout|fetch/i.test(msg)) {
        await new Promise((r) => setTimeout(r, 800 * attempt));
        continue;
      }
      throw err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Failed to analyze meeting transcript with Groq.');
}

function extensionForMime(mimeType: string, originalFilename?: string): string {
  if (originalFilename && /\.[a-z0-9]{2,5}$/i.test(originalFilename)) {
    return originalFilename.replace(/[^\w.\-]/g, '_');
  }
  const map: Record<string, string> = {
    'audio/mpeg': 'mp3',
    'audio/mp3': 'mp3',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/mp4': 'm4a',
    'audio/x-m4a': 'm4a',
    'audio/m4a': 'm4a',
    'audio/ogg': 'ogg',
    'audio/webm': 'webm',
    'audio/flac': 'flac',
    'audio/aac': 'aac',
  };
  const ext = map[mimeType.toLowerCase()] || 'mp3';
  return `meeting-audio.${ext}`;
}

function formatTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export async function transcribeAudioWithGroq(
  buffer: Buffer,
  mimeType: string,
  originalFilename?: string
): Promise<string> {
  const apiKey = getGroqApiKey();
  const safeFilename = extensionForMime(mimeType, originalFilename);

  const form = new FormData();
  const blob = new Blob([new Uint8Array(buffer)], { type: mimeType || 'audio/mpeg' });
  form.append('file', blob, safeFilename);
  form.append('model', TRANSCRIBE_MODEL);
  form.append('response_format', 'verbose_json');
  form.append('temperature', '0');

  const res = await fetch(`${GROQ_API_BASE}/audio/transcriptions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    body: form,
  });

  if (!res.ok) {
    const bodyText = await res.text();
    throw new Error(formatGroqError(res.status, bodyText));
  }

  const data = (await res.json()) as {
    text?: string;
    segments?: Array<{ start?: number; text?: string }>;
  };

  if (Array.isArray(data.segments) && data.segments.length > 0) {
    const lines = data.segments
      .map((seg) => {
        const segText = String(seg.text || '').trim();
        if (!segText) return null;
        const ts = typeof seg.start === 'number' && Number.isFinite(seg.start)
          ? `[${formatTimestamp(seg.start)}] `
          : '';
        return `${ts}${segText}`;
      })
      .filter((line): line is string => line !== null);

    if (lines.length > 0) {
      return lines.join('\n');
    }
  }

  const text = data.text?.trim();
  if (!text) {
    throw new Error('No speech transcript was returned from the uploaded audio file.');
  }
  return text;
}
