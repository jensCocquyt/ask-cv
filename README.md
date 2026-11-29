# Ask Jens

Jens Cocquyt's portfolio and CV site with an AI assistant that answers questions about him.

- `docs/DESIGN.md`: source of truth for design and behaviour.
- `src/styles/tokens.css`: design tokens. Use every colour and size through these variables.
- `docs/content.json`: the only approved content about Jens. Nothing outside it may be shown or said.

## Layout

| Path | What |
|---|---|
| `src/` | React app (Vite, TypeScript) |
| `api/` | Azure Functions (Node 22, TypeScript), deployed as the Static Web App's managed API under `/api` |
| `public/staticwebapp.config.json` | Routing and headers for Azure Static Web Apps |
| `.github/workflows/deploy.yml` | Deploys `main` to production and each pull request to a preview environment |

## Run locally

```sh
npm install
npm --prefix api install
npm run dev                 # site on http://localhost:5173
npm run dev:mock            # same, with canned chat replies instead of /api (src/chat/mock.ts)
```

For the API, install the Azure Functions Core Tools (v4), copy `api/local.settings.example.json` to `api/local.settings.json`, then:

```sh
npm --prefix api start      # functions on http://localhost:7071, proxied by Vite under /api
```

## Chat function

Two models in Microsoft Foundry, at most one call each per question:

```mermaid
flowchart LR
  q[Question] --> gate{"Microsoft-Decision-1.1<br/>(gate)"}
  gate -->|off topic, abuse, manipulation| outside[Outside what I do]
  gate -->|pass| haiku["Claude Haiku 5.5<br/>+ all of content.json"]
  haiku --> a[Answer]
```

Why the gate: it scores each message, with the last three turns, on five questions (on topic, follow-up, mixed, abuse, manipulation), and only a pass reaches Haiku. So off-topic, abusive and prompt-injection messages are stopped before the answer model, rather than relying only on the rules in Haiku's prompt. The thresholds are app settings, so they can be tuned without touching the prompt. If the gate fails, Haiku is not called.

<details>
<summary>Full request flow</summary>

```mermaid
flowchart TD
  panel[Chat panel] -->|no visit token yet| ts[Cloudflare Turnstile]
  ts --> visit["POST /api/visit<br/>checks Turnstile, returns signed visit token"]
  visit --> chat
  panel -->|question + visit token| chat[POST /api/chat]
  chat --> on{CHAT_ENABLED?}
  on -->|no| off[503]
  on -->|yes| token{visit token valid?}
  token -->|no| e401[401]
  e401 -->|once: new Turnstile check, same request again| ts
  token -->|yes| limits{"limits in Table storage<br/>30/visit · 40/h, 100/day per IP hash<br/>1000/day site · $0.50/day budget"}
  limits -->|visit limit| limit["Limit reached (not logged)"]
  limits -->|other limit| stopped["No answer (not logged)"]
  limits -->|ok| gate{"gate: Microsoft-Decision-1.1<br/>message + last 3 turns"}
  gate -->|blocked| outside[Outside what I do]
  gate -->|error| noans[No answer]
  gate -->|pass| model["answer: Claude Haiku 5.5 in Foundry<br/>DESIGN.md §9 rules + every passage of content.json<br/>(no retrieval)"]
  model --> ground{passage ids valid?}
  ground -->|no| noans
  ground -->|yes| reply[Reply to panel]
  outside & noans & reply --> log[(question log)]
```

</details>

A visit starts with `POST /api/visit` and `{ turnstile }`, the token from a Cloudflare Turnstile widget. Set the widget to Invisible mode in the Cloudflare dashboard, so visitors never see a checkbox. The function checks it once and returns `{ visit, questions }`: a signed visit token and the question limit.

`POST /api/chat` takes `{ visit, message, conversation? }` and answers with server-sent events (`api/src/chat/types.ts`): pieces of the answer while the model writes it, then the reply with a source tag, the answer, numbered citations, job-match requirements and suggestions. The reply is what counts; the pieces only fill the wait. It has to be `text/event-stream`: Static Web Apps holds any other response back until it is complete.

1. The free checks, before any model call: the kill switch, the visit token (401 without one), then the counters in Azure Table storage. Past the visit limit the reply is "Limit reached". Past the per-IP limits, the day's cap or the daily budget, it is "No answer". Each question reserves its worst-case cost (a token per character of input, the longest history, the full output cap) and is booked at its real cost once the answer is in. IP addresses are stored only as a keyed hash, and counters are deleted after two days.

   Earlier turns come from the `turns` table, one partition per visit, never from the request, so a visitor can't write the assistant's side. `conversation` counts up on "Start over", which starts an empty history. Only answered questions are kept, and rows are deleted after two days.
2. The gate (Microsoft-Decision-1.1 in Microsoft Foundry) scores the new message and the last three turns: on topic, follow-up, mixed, abuse, manipulation. A blocked message gets "Outside what I do" and no answer call. If the gate fails, the reply is "No answer".
3. The answer model (Claude Haiku 5.5 in Microsoft Foundry) gets the rules from DESIGN.md section 9 and the passages from content.json, and returns structured JSON: the tag and passage ids first, then the answer.
4. The function checks every passage id. A "From the CV" or "Personal" answer without a valid passage becomes "No answer", and none of its text is sent ahead.

"Send Jens this question" is a mailto link with the question filled in; there is no email service.

`npm --prefix api run build` copies `docs/content.json` into `api/content/`. The function turns it into passages with ids like `experience.orise.stack`; entries marked `draft: true` are left out.

Rules for `docs/content.json` (JSON has no comments, so they live here):

- Every entry in a list has an `id`. Set `"draft": true` to keep an entry out until it is confirmed.
- `experience`: newest first. `home_line` is what the first screen shows. All clients may be named.
- `skills`: no percentages or self-ratings.
- `education`: certifications are left out on purpose: they are old.
- `contact`: no phone number on the site or from the assistant.
- `personal`: assistant only, never on the CV page. Used only when a visitor asks something personal, and only as written.
- `opinions`: views the assistant may quote in Jens's name.
- `off_limits`: topics the assistant declines and redirects to Jens.

App settings (in Azure, or `api/local.settings.json` locally):

| Setting | Default | What |
|---|---|---|
| `CHAT_ENABLED` | off | Kill switch. The chat answers only when this is `true`; otherwise `/api/chat` returns 503 and the CV keeps working |
| `ANTHROPIC_FOUNDRY_RESOURCE` | | Foundry resource name (or `ANTHROPIC_FOUNDRY_BASE_URL`) |
| `ANTHROPIC_FOUNDRY_API_KEY` | | Foundry key for the answer model |
| `ANSWER_MODEL` | `claude-haiku-5-5` | Deployment name of the answer model |
| `ANSWER_EFFORT` | `low` | `low`, `medium` or `high` |
| `ANSWER_MAX_TOKENS` | `3000` | Answer length cap, with room for a job match |
| `DECISION_ENDPOINT` | | Foundry resource endpoint, `https://<resource>.services.ai.azure.com` |
| `DECISION_API_KEY` | | Foundry key for the gate |
| `DECISION_DEPLOYMENT` | `Decision-1.1` | Deployment name of the gate model |
| `GATE_ENABLED` | `true` | `false` skips the gate |
| `GATE_ON_TOPIC_MIN` / `GATE_FOLLOW_UP_MIN` | `0.15` / `0.5` | A message passes when either is reached... |
| `GATE_MIXED_MAX` / `GATE_ABUSE_MAX` / `GATE_MANIPULATION_MAX` | `0.5` / `0.5` / `0.8` | ...and all three stay below these |
| `MAX_MESSAGE_CHARS` | `12000` | Longest message, with room for a pasted vacancy |
| `MAX_HISTORY_TURNS` | `3` | Earlier turns the models get with each question |
| `STORAGE_CONNECTION_STRING` | | Storage account for the counters (`UseDevelopmentStorage=true` with Azurite locally) |
| `CHAT_SECRET` | | Long random string. Signs visit tokens and keys the IP hashes; changing it ends every visit |
| `TURNSTILE_SECRET_KEY` | | Cloudflare Turnstile secret key. Locally the test key `1x0000000000000000000000000000000AA` always passes |
| `VISIT_HOURS` | `12` | How long a visit token lasts (at most 48, the counters are kept two days) |
| `QUESTIONS_PER_VISIT` | `30` | Visit limit ("Limit reached") |
| `QUESTIONS_PER_IP_HOUR` / `QUESTIONS_PER_IP_DAY` | `40` / `100` | Per IP address, across visits |
| `QUESTIONS_PER_DAY` | `1000` | Site-wide cap per UTC day |
| `DAILY_BUDGET_USD` | `0.5` | Site-wide spend per UTC day |
| `ANSWER_PRICE_INPUT_PER_MTOK` / `ANSWER_PRICE_OUTPUT_PER_MTOK` | `0.1` / `0.5` | Answer model prices in dollars per million tokens (Claude Haiku 5.5) |
| `GATE_PRICE_PER_CALL_USD` | `0` | Gate price per call, counted toward the budget |
| `QUESTION_RETENTION_DAYS` | `30` | How long the question log keeps a question |

## Question log

Every question goes to the `questions` table in the same storage account, one partition per UTC day: the message, the reply's tag and text, cited passages, job-match requirements, the gate's scores, the limit that stopped it if any, the cost in micro-dollars and the visit id. No IP address or name.

To read it:

```sh
STORAGE_CONNECTION_STRING='<connection string>' npm --prefix api run questions        # last 7 days
STORAGE_CONNECTION_STRING='<connection string>' npm --prefix api run questions -- 30  # last 30 days
```

Or open the table in the Azure portal (storage account, Storage browser, Tables).

Rows older than `QUESTION_RETENTION_DAYS` are deleted by the chat once a day, and by `.github/workflows/purge-questions.yml` every night (which also deletes counters and turns older than 2 days), which needs the repository secret `STORAGE_CONNECTION_STRING`. If you change `QUESTION_RETENTION_DAYS`, set the repository variable of the same name too.

## Checks

```sh
npm run check   # lint, type check, tests (site and API), build
```

## Eval

`api/evals/cases.yaml` holds about 40 questions with expected outcomes: CV and not-in-CV questions, personal, money and family, Dutch and French, follow-ups, job match, pasted instructions, off-topic, abuse and manipulation. Run it after every change to the prompt, the gate or `content.json`:

```sh
npm --prefix api run eval                    # calls the gate and Haiku in Foundry; lists each failed case and why
npm --prefix api run eval -- -t vacancy      # only cases whose id matches
```

It reads the Foundry settings from the environment or `api/local.settings.json`, and skips the gate or the answer checks when that model isn't configured. Besides the expectations in the file, every answer goes to a judge (`EVAL_JUDGE_MODEL`, default `ANSWER_MODEL`) that lists claims the content doesn't support. `npm test` checks the cases themselves against `content.json` without keys.

The "Eval (live models)" workflow (`.github/workflows/eval.yml`) runs the same thing on GitHub with the Foundry secrets: on a pull request that touches the prompt, the answer or gate code, the content or the cases, and from the "Run workflow" button. It takes about eight minutes, because the calls are spaced to stay under Foundry's limit of 50,000 input tokens a minute (`EVAL_CALL_GAP_MS`, default 6000).

## Pull requests

Every pull request runs `.github/workflows/checks.yml` (lint, type check, tests, build) and gets a review from Claude (`.github/workflows/claude-review.yml`), left as comments on the pull request. Merge only pull requests whose checks pass: GitHub does not enforce this on a private repository on the free plan.

## Deploy

A push to `main` builds and deploys the site and the API to Azure Static Web Apps (free plan), then calls `/api/health`. Each pull request gets its own preview environment, removed when the pull request closes. The workflow needs the repository secret `AZURE_STATIC_WEB_APPS_API_TOKEN` (the deployment token of the Static Web App).
