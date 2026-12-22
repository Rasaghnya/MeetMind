import mammoth from 'mammoth';
import { extractText } from 'unpdf';

export interface ParsedTranscriptLine {
  line_number: number;
  speaker: string | null;
  timestamp: string | null;
  text: string;
  raw: string;
}

export interface ParsedTranscriptResult {
  lines: ParsedTranscriptLine[];
  line_count: number;
  has_speakers: boolean;
  has_timestamps: boolean;
}

const TIMESTAMP_PREFIX_RE = /^[\[\(]?\s*((?:\d{1,2}:)?\d{1,2}:\d{2})\s*[\]\)]?\s*[-–:]?\s*/;
const SPEAKER_PREFIX_RE = /^([A-Z][A-Za-z0-9.'’ -]{0,38}):\s+(.*)$/;
const INLINE_TIMESTAMP_SPEAKER_RE = /^([A-Z][A-Za-z0-9.'’ -]{0,38})\s*[\[\(]\s*((?:\d{1,2}:)?\d{1,2}:\d{2})\s*[\]\)]\s*:?\s*(.*)$/;

export function parseTranscriptText(rawText: string): ParsedTranscriptResult {
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawLines = normalized.split('\n');
  const lines: ParsedTranscriptLine[] = [];

  let hasSpeakers = false;
  let hasTimestamps = false;

  for (let i = 0; i < rawLines.length; i += 1) {
    const raw = rawLines[i];
    const trimmed = raw.trim();
    if (!trimmed) continue;

    let remaining = trimmed;
    let timestamp: string | null = null;
    let speaker: string | null = null;

    // Pattern 1: "Speaker [00:12:34]: Text"
    const inlineMatch = remaining.match(INLINE_TIMESTAMP_SPEAKER_RE);
    if (inlineMatch) {
      speaker = inlineMatch[1].trim();
      timestamp = inlineMatch[2].trim();
      remaining = inlineMatch[3].trim();
    } else {
      // Pattern 2: "[00:12:34] Speaker: Text" or "00:12:34 Text"
      const tsMatch = remaining.match(TIMESTAMP_PREFIX_RE);
      if (tsMatch) {
        timestamp = tsMatch[1].trim();
        remaining = remaining.slice(tsMatch[0].length).trim();
      }
      const spMatch = remaining.match(SPEAKER_PREFIX_RE);
      if (spMatch) {
        const candidateSpeaker = spMatch[1].trim();
        if (candidateSpeaker.split(/\s+/).length <= 4 && !/^(http|https|note|topic|agenda|date|meeting|summary)$/i.test(candidateSpeaker)) {
          speaker = candidateSpeaker;
          remaining = spMatch[2].trim();
        }
      }
    }

    if (speaker) hasSpeakers = true;
    if (timestamp) hasTimestamps = true;

    lines.push({
      line_number: lines.length + 1,
      speaker,
      timestamp,
      text: remaining || trimmed,
      raw: trimmed,
    });
  }

  return {
    lines,
    line_count: lines.length,
    has_speakers: hasSpeakers,
    has_timestamps: hasTimestamps,
  };
}

function normalizeForMatch(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(value: string): Set<string> {
  const stopWords = new Set(['the', 'and', 'for', 'that', 'this', 'with', 'are', 'was', 'were', 'from', 'will', 'can', 'has', 'have', 'had', 'not', 'but', 'our', 'your', 'about', 'into', 'they', 'them', 'then', 'also', 'just', 'very', 'been', 'should', 'would', 'could']);
  const tokens = normalizeForMatch(value).split(' ');
  return new Set(tokens.filter((t) => t.length > 2 && !stopWords.has(t)));
}

export interface EvidenceMatchResult {
  line_number: number | null;
  speaker: string | null;
  timestamp: string | null;
}

export function locateEvidenceInTranscript(
  evidenceQuote: string | null | undefined,
  lines: ParsedTranscriptLine[],
  fallbackSpeaker?: string | null,
  fallbackTimestamp?: string | null
): EvidenceMatchResult {
  if (!evidenceQuote || !evidenceQuote.trim() || lines.length === 0) {
    return {
      line_number: null,
      speaker: fallbackSpeaker || null,
      timestamp: fallbackTimestamp || null,
    };
  }

  const normalizedQuote = normalizeForMatch(evidenceQuote);
  if (!normalizedQuote) {
    return { line_number: null, speaker: fallbackSpeaker || null, timestamp: fallbackTimestamp || null };
  }

  // 1. Exact or substring match against line text or raw line
  for (const line of lines) {
    const normRaw = normalizeForMatch(line.raw);
    const normText = normalizeForMatch(line.text);
    if (normRaw.includes(normalizedQuote) || normText.includes(normalizedQuote)) {
      return {
        line_number: line.line_number,
        speaker: line.speaker || fallbackSpeaker || null,
        timestamp: line.timestamp || fallbackTimestamp || null,
      };
    }
  }

  // 2. Reverse substring if quote contains a full substantive line
  for (const line of lines) {
    const normText = normalizeForMatch(line.text);
    if (normText.length >= 20 && normalizedQuote.includes(normText)) {
      return {
        line_number: line.line_number,
        speaker: line.speaker || fallbackSpeaker || null,
        timestamp: line.timestamp || fallbackTimestamp || null,
      };
    }
  }

  // 3. Best token-overlap match (strict minimum threshold so we never invent a bad link)
  const quoteTokens = tokenize(evidenceQuote);
  if (quoteTokens.size >= 2) {
    let bestScore = 0;
    let bestLine: ParsedTranscriptLine | null = null;
    for (const line of lines) {
      const lineTokens = tokenize(line.text);
      if (lineTokens.size === 0) continue;
      let intersection = 0;
      for (const tok of quoteTokens) {
        if (lineTokens.has(tok)) intersection += 1;
      }
      const coverage = intersection / Math.min(quoteTokens.size, Math.max(lineTokens.size, 3));
      const recall = intersection / quoteTokens.size;
      const score = (coverage + recall) / 2;
      if (score > bestScore && intersection >= 2) {
        bestScore = score;
        bestLine = line;
      }
    }
    if (bestLine && bestScore >= 0.48) {
      return {
        line_number: bestLine.line_number,
        speaker: bestLine.speaker || fallbackSpeaker || null,
        timestamp: bestLine.timestamp || fallbackTimestamp || null,
      };
    }
  }

  return {
    line_number: null,
    speaker: fallbackSpeaker || null,
    timestamp: fallbackTimestamp || null,
  };
}

export async function extractTranscriptFromDocument(buffer: Buffer, originalName: string, mimeType: string): Promise<string> {
  const lowerName = originalName.toLowerCase();

  if (lowerName.endsWith('.txt') || lowerName.endsWith('.md') || mimeType === 'text/plain') {
    const text = buffer.toString('utf8').trim();
    if (!text) {
      throw new Error('The uploaded text file is empty.');
    }
    return text;
  }

  if (lowerName.endsWith('.pdf') || mimeType === 'application/pdf') {
    const uint8 = new Uint8Array(buffer);
    const result = await extractText(uint8, { mergePages: true });
    const text = (Array.isArray(result.text) ? result.text.join('\n') : String(result.text || '')).trim();
    if (!text) {
      throw new Error('No readable text could be extracted from this PDF. It may be scanned or image-only.');
    }
    return text;
  }

  if (
    lowerName.endsWith('.docx') ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const result = await mammoth.extractRawText({ buffer });
    const text = String(result.value || '').trim();
    if (!text) {
      throw new Error('The uploaded DOCX document contains no readable text.');
    }
    return text;
  }

  throw new Error('Unsupported file format. Upload a .txt, .pdf, or .docx transcript file.');
}
