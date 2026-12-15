# Ask Jens

My portfolio and CV site, with an AI assistant that answers visitors' questions about my work, using only what is in my CV.

**Live:** https://jenscocquyt.dev

## What it does

- A one-page CV, rendered from one content file (`docs/content.json`).
- A chat where visitors ask about me. Answers stream in, and an answer from the CV is only shown once the passages it rests on check out.
- Paste a vacancy or a job link and the assistant checks each requirement against the CV: covered, partly covered, or not in the CV. No scores.

## Stack

React 19, TypeScript and Vite on Azure Static Web Apps. The API (Node 22, Hono) runs as an Azure Function in Sweden Central. Claude Haiku 5.5 in Microsoft Foundry through the Vercel AI SDK, Azure Table storage, Cloudflare Turnstile, Vitest, GitHub Actions.

## Design choices

- **No retrieval.** The content is about 5,000 tokens, so every passage goes into one cached prompt. Nothing to keep in sync, no retrieval step that can miss a passage.
- **One model, one tool.** A job match goes through a `check_job_fit` tool; everything else is one Haiku call.
- **Grounding checked in code.** The model returns the passage ids behind each answer; a CV answer without valid ids becomes "No answer". Whether the claim itself is right is measured by the live eval.
- **Abuse is capped.** Signed visit tokens, per-visit, per-IP and site-wide limits and a daily budget are checked before any model call. IPs are only stored as a keyed hash.
- **One content file** for the CV page and the assistant, so they can't drift apart.

```mermaid
flowchart LR
  q[Question] --> haiku["Claude Haiku 5.5<br/>+ all of content.json"]
  haiku -->|outside: off topic, abuse, rule changes| outside[Outside what I do]
  haiku -->|job match| tool["check_job_fit<br/>a second Haiku call lists<br/>the vacancy's requirements"]
  tool -->|requirements with evidence| haiku
  haiku -->|other tags| a[Answer]
```

### One question through the code

```mermaid
sequenceDiagram
  participant P as Chat panel
  participant R as routes/chat.ts
  participant Q as chat/question.ts
  participant A as chat/answer.ts
  participant J as jobfit/
  P->>R: POST /api/chat (after middleware: kill switch, size, JSON, visit token)
  R->>Q: answerQuestion
  Q->>Q: limits (Table storage), earlier turns
  Q->>A: streamAnswer
  A->>J: check_job_fit (job match only): read the page, list requirements
  J-->>A: requirements with evidence
  A-->>P: answer text as it is written (server-sent events)
  A-->>Q: reply + usage
  Q->>Q: passage check (chat/grounding.ts)
  Q-->>P: the checked reply
  Q->>Q: book the cost, log the question, keep the turn
```

## Known limitations

- Answers can still be wrong: the live eval passes every behaviour check, but scores the wording around 96%.
- "Not in the CV" and job-match text isn't checked against passages.
- LinkedIn sometimes refuses the server; Indeed and Glassdoor always do. The assistant then asks for the main requirements.
- The first question after a quiet spell waits a few seconds for a cold start.

## How it was built

I wrote the spec (`docs/DESIGN.md`), chose the architecture and reviewed every change; Claude Code wrote most of the code. The live eval in `api/evals/` checks that a prompt or model change doesn't make answers worse.

## Layout

| Path | What |
|---|---|
| `src/` | The site (React) |
| `api/src/` | The API: `app.ts` (Hono app), `routes/`, `chat/`, `jobfit/` (job match), `azure.ts` (Azure Function entry) |
| `infra/` | Bicep for the Function App |
| `docs/DESIGN.md` | Source of truth for design and behaviour |
| `docs/content.json` | The only approved content about me |
| `docs/operations.md` | Settings, eval, deploys, the full request flow |

## Run locally

```sh
npm install && npm --prefix api install
npm run dev                 # site on http://localhost:5173
npm run dev:mock            # same, with canned chat replies
npm --prefix api run serve  # API on :8080 (copy api/.env.example to api/.env first)
npm run check               # lint, format, type check, tests, build
```

## License

The code is MIT licensed. The content about me (`docs/content.json`, the CV PDF and images) is not.
