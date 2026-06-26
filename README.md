# X Engagement Reply Agent

Targeted Author X Polling, Engagement Detection, and Recommended Reply Workflow

> 🎬 **Demo walkthrough:** see [`My Movie.mp4`](./My%20Movie.mp4) in this repo (tracked via Git LFS).
>
> 🌐 **Live runtime:** **https://x-engagement-reply-agent.onrender.com** — open the dashboard and click "Run Pipeline" on the Results tab. See [Live Deployment](#live-deployment-render).

## Overview

A standalone, code-managed agent that:

1. **Polls X authors** for new posts (mock client included, real X API v2 supported)
2. **Matches posts** against Soofi Safavi articles via hosted MCP semantic similarity
3. **Generates reply drafts** using LLM with 6 distinct prompt strategies
4. **Creates Asana approval tasks** for human review before posting (mock client included)

All configuration — watched authors, thresholds, and reply prompts — is managed through version-controlled YAML and Markdown files. No database or admin UI required.

## Prerequisites

- **Node.js 22+** (check with `node -v`)
- **OpenAI API key** (required for LLM reply generation)
- X API bearer token — optional, mock client included
- Asana PAT — optional, mock client included

## Setup

```bash
# 1. Clone and enter the project
cd x-engagement-agent

# 2. Install dependencies
npm install

# 3. Configure environment
cp .env.example .env
```

Edit `.env` and add your OpenAI API key:

```
OPENAI_API_KEY=sk-your-key-here
```

That's the only required credential. X and Asana use mock clients by default.

## Live Deployment (Render)

The app is deployed as a public web service on [Render](https://render.com) so it
can be exercised in a browser without any local setup. A [`render.yaml`](./render.yaml)
Blueprint is included.

To deploy your own instance:

1. On Render: **New + → Web Service** and connect this repo.
2. Choose the branch to deploy. Render auto-detects the `Dockerfile`.
3. Set **`OPENAI_API_KEY`** in the Environment tab (required). Leave
   `X_BEARER_TOKEN` / `ASANA_PAT` unset to use the built-in mock clients.
4. Deploy. Render injects `PORT`; the server reads it automatically.

Once live, open the URL and click **Run Pipeline** on the Results tab to exercise
the full poll → MCP match → LLM draft → Asana-preview workflow end to end.

> Free-tier note: the service sleeps after ~15 min idle and cold-starts (~50s) on
> the next request — the first page load may take a moment.

## Running

### Option 0: Docker (easiest — no local Node setup)

Requires Docker with Compose v2.

```bash
cp .env.example .env      # then add your OPENAI_API_KEY
docker compose up --build
```

Open **http://localhost:3000**.

`config/`, `prompts/`, and `state/` are mounted from the host, so you can edit
prompts, the watchlist, or settings and re-run from the dashboard **without
rebuilding** — and polling state persists across restarts. Stop with `Ctrl+C`
(or `docker compose down`).

### Option 1: Web Dashboard (recommended for demo)

```bash
npm run dashboard
```

Open **http://localhost:3000** in your browser. The dashboard has 4 tabs:

- **Results** — Click "Run Pipeline" to trigger a run. Shows posts, article matches with similarity scores, and generated reply drafts with "Post on X" compose links
- **Config** — Current settings, watchlist, and prompt slots from YAML files
- **Prompts** — Full text of system prompt, constraints, and all 6 reply strategies
- **Asana Preview** — Mock Asana parent tasks and approval subtasks after a run

Use the header controls to filter by author and toggle dry-run mode.

### Option 2: CLI

```bash
# Check current config and state
npm run status

# Dry-run (no Asana writes, no state saved)
npm run start:dry

# Full run (persists state, creates Asana tasks if configured)
npm start

# Single author, dry-run
npx tsx src/index.ts run --dry-run --author pmarca

# Override batch size
npx tsx src/index.ts run --batch-size 2
```

## What Happens During a Run

1. **Config loaded** from `config/settings.yaml`, `config/watchlist.yaml`, and `prompts/*.md`
2. **X posts fetched** — mock client returns 3 realistic posts per author (or real X API v2 if `X_BEARER_TOKEN` is set)
3. **Each post is sent to the live MCP** at `investors-mcp.vercel.app` for semantic similarity matching against Soofi Safavi's published articles
4. **Articles above the threshold** (default 0.7) are selected — top 3 per post
5. **LLM generates 6 reply drafts** per article (one per prompt strategy in `prompts/replies/`)
6. **Asana tasks are created** — mock client logs them (or real Asana if `ASANA_PAT` is set)
7. **Structured run summary** is printed with counts and per-author details
8. **State persisted** to `state/agent-state.json` (cursors, processed IDs) — skipped in dry-run

## Connecting Real Services

### X API (optional)

Set `X_BEARER_TOKEN` in `.env` with a v2 bearer token from the [X Developer Portal](https://developer.x.com). The agent will use the real user timeline endpoint instead of mock data.

### Asana (optional)

Set these in `.env`:
```
ASANA_PAT=your-personal-access-token
ASANA_PROJECT_GID=your-project-gid
```

The agent will create real parent tasks and approval subtasks in your Asana project.

### LLM (required)

`OPENAI_API_KEY` is the only required credential. The model is configurable in `config/settings.yaml` via the `modelId` field (default: `gpt-4.1-mini`).

## Architecture

```
Schedule trigger (cron / manual CLI)
  → Load config from YAML + prompts from Markdown
  → Select author batch (cursor rotation)
  → For each author: fetch new X posts
  → For each post:
      → Query MCP for Soofi article similarity
      → Threshold gate (task creation + article recommendation)
      → Generate LLM reply drafts (1 per prompt slot × qualified article)
      → Create Asana parent task + approval subtasks
  → Persist state (cursors, processed IDs)
  → Emit structured run summary
```

## Project Structure

```
x-engagement-agent/
├── config/
│   ├── settings.yaml          # Thresholds, model, poll settings
│   └── watchlist.yaml         # Authors to monitor
├── prompts/
│   ├── system.md              # System persona (Soofi's voice)
│   ├── constraints.md         # Global constraints (280 chars, tone)
│   └── replies/
│       ├── 01-recommend-and-draft.md
│       ├── 02-contrarian-take.md
│       ├── 03-practical-question.md
│       ├── 04-data-point.md
│       ├── 05-pattern-recognition.md
│       └── 06-agree-and-extend.md
├── state/                     # Runtime state (gitignored)
├── src/
│   ├── index.ts               # CLI entry point
│   ├── pipeline.ts            # Core orchestration
│   ├── config/                # YAML + prompt loading, Zod schemas
│   ├── x-api/                 # X API client (mock + real)
│   ├── mcp/                   # MCP article matching client
│   ├── llm/                   # LLM reply generation
│   ├── asana/                 # Asana task creation (mock + real)
│   ├── state/                 # JSON state persistence
│   └── utils/                 # Logger, run summary
└── test/                      # Unit + integration tests
```

## Code-Managed Configuration

### Settings (`config/settings.yaml`)

| Field | Description | Default |
|-------|-------------|---------|
| `pollIntervalMinutes` | Polling frequency | 2 |
| `defaultBatchSize` | Authors per run | 5 |
| `defaultMaxPostsPerAuthor` | Max posts fetched per author | 20 |
| `defaultTopK` | Articles returned from MCP | 10 |
| `asanaTaskSimilarityThreshold` | Min score to create parent task (0=always) | 0 |
| `articleSimilarityThreshold` | Min score per article for subtasks | 0.7 |
| `modelId` | LLM model identifier | gpt-4.1-mini |

### Watchlist (`config/watchlist.yaml`)

```yaml
authors:
  - author: "Marc Andreessen"
    handle: "pmarca"
    company: "a16z"
    aliases:
      handles: []
      authors: []
    active: true
```

### Prompts (`prompts/replies/*.md`)

Add, remove, or reorder prompts by editing Markdown files. Files are sorted by filename prefix number.

To add a 7th prompt variant:
1. Create `prompts/replies/07-your-style.md`
2. Re-run the agent — no code changes needed

## MCP Integration

The agent queries the hosted MCP endpoint for semantic article matching:

- **Endpoint**: `https://investors-mcp.vercel.app/mcp`
- **Transport**: Streamable HTTP (JSON-RPC)
- **Tool**: `queryInvestorContent` (read-only, no auth required)
- **Scope**: Soofi Safavi articles, full-text segments

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `OPENAI_API_KEY` | Yes | OpenAI API key for LLM reply generation |
| `X_BEARER_TOKEN` | No | X API v2 bearer token (uses mock if unset) |
| `ASANA_PAT` | No | Asana personal access token (uses mock if unset) |
| `ASANA_PROJECT_GID` | No | Asana project for task creation |
| `ASANA_WORKSPACE_GID` | No | Asana workspace |
| `ASANA_SECTION_GID` | No | Asana section within project |
| `ASANA_ASSIGNEE_GID` | No | Default task assignee |
| `LOG_LEVEL` | No | Logging level (default: info) |

## Dry-Run Mode

Use `--dry-run` to execute the full pipeline without side effects:
- X polling proceeds normally (read-only)
- MCP queries proceed normally (read-only)
- LLM drafts are generated (for review)
- Asana task creation is **skipped** (logged as "would create")
- State file is **not updated** (cursors don't advance)

## Modifying Prompts (No Code Changes Needed)

### Change reply tone

Edit any file in `prompts/replies/`, for example change `02-contrarian-take.md` to be more aggressive. Re-run the pipeline — the new tone appears immediately.

### Add a new prompt variant

```bash
# Create a 7th prompt file
cat > prompts/replies/07-storytelling.md << 'EOF'
# Prompt 7 — Storytelling

Draft a response that tells a brief story or anecdote inspired by Soofi's articles
that relates to the target post. Make it personal and engaging.
EOF

# Re-run — the new prompt is automatically picked up
npm run start:dry
```

### Remove a prompt

Delete the `.md` file. Re-run. That prompt slot disappears.

### Change thresholds

Edit `config/settings.yaml`:
- Set `articleSimilarityThreshold: 0.9` for stricter matching
- Set `asanaTaskSimilarityThreshold: 0.5` to gate parent task creation

### Add/remove watched authors

Edit `config/watchlist.yaml`. Set `active: false` to disable an author without removing them.

## Demo Scenarios

1. **End-to-end**: Poll → match → draft → Asana task creation
2. **Threshold met**: Post with high similarity → multiple reply subtasks
3. **Threshold not met**: Post with low similarity → no subtasks
4. **Edit prompt**: Modify a prompt file → see different draft on next run
5. **Add prompt**: Add new `.md` file → additional subtask per article
6. **X compose link**: Subtask contains clickable link to draft reply on X
7. **Dry-run**: Same output without Asana writes or state changes

## Tech Stack

- **Runtime**: Node.js 22+ with tsx
- **Language**: TypeScript 5.8+ (ESM)
- **LLM**: Vercel AI SDK + OpenAI
- **MCP**: @modelcontextprotocol/sdk
- **Config**: YAML + Zod validation
- **Logging**: pino (structured JSON)

## References

- [investors-mcp (reference implementation)](https://github.com/prismteam-ai/investors-mcp)
- [Soofi XYZ Team Kit](https://github.com/soofi-xyz/soofi-xyz-team-kit)
- [X Engagement Reply Agent spec](https://github.com/prismteam-ai/x-engagement-reply-agent)
