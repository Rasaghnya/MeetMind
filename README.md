# MeetMind

MeetMind is an evidence-backed meeting intelligence application that converts transcripts and recordings into structured, reviewable insights. It uses Groq for AI analysis and transcription, SQLite for local persistence, Express for the API, and React with TypeScript for the interface.

##liveDemo : meetmind-229h.onrender.com
##liveDemo : https://meetmind-229h.onrender.com

## Features

- Paste a meeting transcript or upload TXT, Markdown, PDF, DOCX, or audio files.
- Transcribe MP3, WAV, M4A, OGG, WebM, FLAC, and AAC recordings with Groq Whisper.
- Extract:Rasaghnya
MeetMind

- Risks
- Executive summaries
- Discussion topics
- Decisions
- Action items
- Unresolved points
- Follow-up questions
- Distinguish explicit, inferred, AI-suggested, and unresolved findings.
- Link decisions and tasks to exact transcript evidence.
- Confirm, reject, edit, complete, or resolve extracted items.
- Preserve human-approved changes when reports are regenerated.
- Synchronize action items with Google Calendar.
- Stream transcription and analysis progress through WebSockets.
- Export meeting reports to PDF or workspace data to CSV/ZIP.
- Evaluate AI extraction quality with precision, recall, F1, TP, FP, and FN metrics.

## Tech Stack

### Frontend

- React 19
- React Router 7
- TypeScript
- Vite 8
- Tailwind CSS 4
- Recharts
- Lucide React
- jsPDF and jsPDF-AutoTable

### Backend

- Node.js
- Express 4
- TypeScript executed with `tsx`
- Node SQLite (`node:sqlite`)
- SQLite WAL mode
- Multer
- WebSocket (`ws`)
- Groq OpenAI-compatible API
- Mammoth for DOCX extraction
- `unpdf` for PDF extraction

### Authentication and Integrations

- Scrypt password hashing
- SHA-256-hashed seven-day session tokens
- Firebase Google authentication
- Google Calendar API
- In-memory OAuth access-token handling

## Architecture

```text
Browser (React)
   |
   | REST API + WebSocket
   v
Express server
   |
   +-- Authentication and session middleware
   +-- Meeting, transcript, and report routes
   +-- Groq transcription and structured analysis
   +-- Transcript parsing and evidence matching
   +-- Evaluation and scoring
   +-- Google Calendar integration
   |
   v
SQLite database
```

Vite middleware serves the React application during development. In production, Express serves the compiled `dist` directory and provides the API and WebSocket server from the same process.

## Getting Started

### Prerequisites

- Node.js 22 or later
- npm or Bun
- A Groq API key
- Optional: a Firebase project configured for Google Sign-In
- Optional: a Google OAuth project configured for Google Calendar access

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment variables

Copy the example configuration:

```bash
cp .env.example .env
```

Set the following values:

```dotenv
GROQ_API_KEY=your_groq_api_key

# Optional model overrides
GROQ_MODEL=openai/gpt-oss-120b
GROQ_TRANSCRIBE_MODEL=whisper-large-v3-turbo

# Optional
GROQ_MAX_COMPLETION_TOKENS=16384
PORT=3000
NODE_ENV=development
```

Never expose `GROQ_API_KEY` in browser code or commit it to source control.

### 3. Start the application

```bash
npm run dev
```

Open:

```text
http://localhost:3000
```

The WebSocket endpoint is available at:

```text
/ws/analysis
```

## Available Scripts

| Command | Description |
|---|---|
| `npm run dev` | Starts Express and Vite in development mode |
| `npm run build` | Builds the React application into `dist` |
| `npm start` | Starts the server in the current environment |
| `npm run preview` | Starts Vite preview mode |
| `npm run lint` | Runs TypeScript checks with `tsc --noEmit` |
| `npm run clean` | Removes generated build/server output |

## Google Sign-In and Calendar Setup

1. Create or select a Firebase project.
2. Enable the Google sign-in provider.
3. Add the application domain to Firebase Authorized Domains.
4. Add the Google OAuth client to [firebase-applet-config.json](firebase-applet-config.json).
5. Enable the Google Calendar API.
6. Configure an OAuth consent screen.
7. Add test users while the consent screen is in Testing mode.
8. Request the `calendar.events` scope when the user connects Calendar.

Google Sign-In and Calendar access are separate flows:

- Google Sign-In verifies the user's identity and basic profile.
- Google Calendar access is requested only when Calendar integration is explicitly connected.

## Usage

1. Register or sign in.
2. Open **New Analysis**.
3. Paste text or upload a document/audio recording.
4. Enter a title, meeting date, and participants.
5. Review the transcript.
6. Run analysis.
7. Confirm or reject decisions and action items.
8. Edit owners, deadlines, priorities, status, and unresolved-point resolution.
9. Optionally connect Google Calendar and sync tasks.
10. Export the analysis or use evaluation datasets to measure AI quality.

## Project Structure

```text
.
├── server.ts                         # Express application and API routes
├── server/
│   ├── auth.ts                       # Password, session, and CSRF handling
│   ├── calendar.ts                   # Google Calendar API integration
│   ├── db.ts                         # SQLite schema and database helpers
│   ├── evaluation.ts                 # Precision, recall, F1, and item matching
│   ├── groq.ts                       # Groq structured analysis and transcription
│   ├── transcript.ts                 # Transcript parsing and document extraction
│   └── ws.ts                         # Authenticated real-time event server
├── src/
│   ├── App.tsx                       # Application router
│   ├── main.tsx                      # React entry point
│   ├── index.css                     # Tailwind and global styles
│   ├── types.ts                      # Shared frontend TypeScript types
│   ├── assets/                       # Images and static assets
│   ├── components/                   # Reusable UI components
│   ├── context/AuthContext.tsx       # Authentication and live-event state
│   ├── lib/
│   │   ├── api.ts                    # REST client and PDF export helpers
│   │   ├── firebaseAuth.ts           # Firebase and Google OAuth helpers
│   │   ├── ws.ts                     # WebSocket React hook
│   │   └── demoTranscript.ts         # Demo meeting and evaluation data
│   └── pages/                        # Dashboard and feature pages
├── data/
│   └── meetmind.sqlite               # Persistent application database
├── firebase-applet-config.json       # Public Firebase web configuration
├── index.html                        # Browser entry document
├── vite.config.ts                    # Vite and Tailwind configuration
├── tsconfig.json                     # TypeScript configuration
└── package.json                      # Dependencies and scripts
```

## Database

MeetMind uses a local SQLite database at:

```text
data/meetmind.sqlite
```

The schema includes:

| Table | Purpose |
|---|---|
| `users` | User accounts and AI/calendar preferences |
| `sessions` | Hashed authentication session tokens |
| `meetings` | Meeting metadata and status |
| `transcripts` | Raw and parsed meeting transcripts |
| `analysis_reports` | Versioned AI analysis reports |
| `decisions` | Extracted decisions and review status |
| `action_items` | Tasks, owners, deadlines, status, and Calendar links |
| `unresolved_points` | Open or resolved discussion points |
| `evidence_references` | Transcript evidence linked to extracted items |
| `evaluation_datasets` | Benchmark transcripts and saved metrics |
| `ground_truth_annotations` | Human-labelled evaluation answers |

SQLite foreign keys and WAL mode are enabled at startup.

## Analysis Process

1. Transcript text is normalized and parsed into timestamped/speaker-aware lines.
2. A strict structured-output prompt is sent to Groq.
3. Groq returns summary, topics, decisions, action items, unresolved points, risks, and follow-up questions.
4. Output values are validated and sanitized.
5. AI suggestions are omitted if disabled by the user.
6. Evidence quotes are matched against original transcript lines.
7. Items are stored with line numbers, speaker names, timestamps, confidence, and classification.
8. Confirmed or edited items are preserved during regeneration.
9. New findings are deduplicated before insertion.

## Evaluation

The evaluation page compares manually annotated ground truth with live Groq predictions.

Calculated metrics include:

- **TP**: matched expected and predicted items
- **FP**: predicted items with no match
- **FN**: expected items that were not predicted
- **Precision**: `TP / (TP + FP)`
- **Recall**: `TP / (TP + FN)`
- **F1**: `2 * Precision * Recall / (Precision + Recall)`

Owners and deadlines are also compared using normalized text matching.

## API Overview

All protected endpoints require a valid session. Authentication supports:

- an `Authorization: Bearer <token>` header,
- the `mm_session` HttpOnly session cookie.

Main endpoint groups:

| Group | Examples |
|---|---|
| Authentication | `/api/auth/register`, `/api/auth/login`, `/api/auth/google`, `/api/auth/logout` |
| Dashboard | `/api/dashboard/stats` |
| Meetings | `/api/meetings`, `/api/meetings/:id` |
| Transcript | `/api/meetings/extract-file`, `/api/meetings/:id/transcript` |
| Audio | `/api/meetings/transcribe-audio` |
| Analysis | `/api/meetings/:id/analyze`, `/api/meetings/:id/regenerate` |
| Review | `/api/decisions/:id`, `/api/action-items/:id`, `/api/unresolved/:id` |
| Calendar | `/api/calendar/events`, `/api/calendar/push-action-item/:id` |
| Evaluation | `/api/evaluation/datasets`, `/api/evaluation/datasets/:id/run` |
| Export | `/api/meetings/:id/export`, `/api/export/workspace` |

## Security Notes

- Passwords are hashed using `crypto.scryptSync`.
- Session values in the database are SHA-256 hashes, not raw session tokens.
- Session cookies use `HttpOnly`, `Secure`, and cross-site isolation attributes.
- Cookie-authenticated mutations include cross-site request and origin defenses.
- API records are restricted to the authenticated user.
- Groq API keys remain server-side.
- Google Calendar access tokens are kept in browser memory rather than local/session storage.

## Production Build

```bash
npm run build
npm start
```

Set the production environment variables and ensure `GROQ_API_KEY` is available to the server.

If `NODE_ENV=production`, Express serves `dist/` and falls back to `index.html` for React Router routes.

## Troubleshooting

### Groq authentication failed

Verify `GROQ_API_KEY` and restart the server.

### PDF text extraction returned no text

The PDF may contain only scanned images. OCR is required before uploading a text-readable document.

### Google Sign-In reports an unauthorized domain

Add the frontend hostname to Firebase Authentication authorized domains.

### Google Sign-In reports access denied

The OAuth app may be in Testing mode. Add the Google account to the OAuth audience test users or publish the consent screen.

### Calendar access expired

Reconnect Google Calendar from Settings or the Dashboard.

### SQLite database changes do not appear

Restart the server and verify that the process has read/write access to the `data` directory.
