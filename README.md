# Ask Jens

My portfolio and CV site, with an AI assistant that answers visitors' questions about my work, using only what is in my CV.

**Live:** https://lemon-bush-0577d5b0f.3.azurestaticapps.net

![The CV page with the chat open, answering "Has he built anything real-time?"](docs/images/screenshot.png)

## What it does

- A one-page CV, rendered from a single content file (`docs/content.json`).
- A chat panel where visitors ask about me. Answers stream in, and an answer that claims something from the CV is only shown once the passages it is based on check out.
- Paste a vacancy and the assistant checks each requirement against the CV: backed, thin, or nothing found. No scores.
- "Send Jens this question" emails me a question the assistant can't answer.

## Stack

React 19, TypeScript and Vite for the site. The site on Azure Static Web Apps, the API (Node 22, Hono) as an Azure Container App in Sweden Central. Claude Haiku 5.5 and Microsoft-Decision-1.1 in Microsoft Foundry, Haiku through the Vercel AI SDK. Azure Table storage, Azure Communication Services Email and Cloudflare Turnstile. Vitest and Testing Library, GitHub Actions.

## Design choices

- **No retrieval.** The CV is small, so every passage goes into the prompt. No vector store to keep in sync, and the model never misses a passage.
- **A gate before the answer model.** A separate classifier scores each message for topic, abuse and prompt injection. Only a pass reaches the answer model, and if the gate fails, nothing is answered.
- **Grounding is checked in code.** The model returns the passage ids behind each answer. A CV or personal answer without valid ids becomes "No answer" instead of a guess.
- **Abuse costs nothing.** Signed visit tokens, per-visit, per-IP and site-wide limits, and a daily dollar budget are checked before any model call. IP addresses are only stored as a keyed hash.
- **One content file.** The CV page and the assistant both read `docs/content.json`, so they can't drift apart.

## How it was built

Built with Claude Code as a pair programmer, so many commits are authored by Claude.

## Working on it

- `docs/DESIGN.md`: source of truth for design and behaviour.
- `src/styles/tokens.css`: design tokens. Use every colour and size through these variables.
- `docs/content.json`: the only approved content about Jens. Nothing outside it may be shown or said.

## Layout

| Path | What |
|---|---|
| `src/` | React app (Vite, TypeScript) |
| `api/` | The API (Node 22, TypeScript). `src/http/` has the handlers (plain `Request` in, `Response` out), `src/server.ts` serves them with Hono, run as an Azure Container App |
| `infra/container-app.bicep` | The Container App, its environment, logs, table storage and role assignments |
| `public/staticwebapp.config.json` | Routing and headers for Azure Static Web Apps |
| `.github/workflows/deploy.yml` | Deploys `main` to production and each pull request to a preview environment |

## Run locally

```sh
npm install
npm --prefix api install
npm run dev                 # site on http://localhost:5173
npm run dev:mock            # same, with canned chat replies instead of /api (src/chat/mock.ts)
```

For the API, copy `api/.env.example` to `api/.env`, then:

```sh
npm --prefix api run serve  # API on http://localhost:8080, proxied by Vite under /api
```

Or as the container: `docker build -f api/Dockerfile -t ask-cv-api .`, then `docker run -p 8080:8080 --env-file api/.env ask-cv-api`.

## Chat function

Two models in Microsoft Foundry, at most one call each per question:

```mermaid
flowchart LR
  q[Question] --> gate{"Microsoft-Decision-1.1<br/>(gate)"}
  gate -->|off topic, abuse, manipulation| outside[Outside what I do]
  gate -->|pass| haiku["Claude Haiku 5.5<br/>+ all of content.json"]
  haiku --> a[Answer]
```

Why the gate: it scores each message, with the last six turns, on five questions (on topic, follow-up, mixed, abuse, manipulation), and only a pass reaches Haiku. So off-topic, abusive and prompt-injection messages are stopped before the answer model, rather than relying only on the rules in Haiku's prompt. The thresholds are app settings, so they can be tuned without touching the prompt. If the gate fails, Haiku is not called.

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
  limits -->|ok| gate{"gate: Microsoft-Decision-1.1<br/>message + last 6 turns"}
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

`POST /api/chat` takes `{ visit, message, conversation? }` and answers with server-sent events (`api/src/chat/types.ts`): pieces of the answer while the model writes it, then the reply with its tag, the answer, job-match requirements and, for an off-topic message, questions to try instead. Passage ids stay on the server, in the question log. The reply is what counts; the pieces only fill the wait. It is `text/event-stream`, which proxies pass through as it is written.

1. The free checks, before any model call: the kill switch, the visit token (401 without one), then the counters in Azure Table storage. Past the visit limit the reply is "Limit reached". Past the site-wide limit per minute it asks to try again in a minute. Past the per-IP limits, the day's cap or the daily budget, it is "No answer". Each question reserves its worst-case cost (a token per character of input, the longest history, the full output cap) and is booked at its real cost once the answer is in. IP addresses are stored only as a keyed hash, and counters are deleted after two days.

   Earlier turns come from the `turns` table, one partition per visit, never from the request, so a visitor can't write the assistant's side. `conversation` counts up on "Start over", which starts an empty history. Only answered questions are kept, and rows are deleted after two days.
2. The gate (Microsoft-Decision-1.1 in Microsoft Foundry) scores the new message and the last six turns: on topic, follow-up, mixed, abuse, manipulation. A blocked message gets "Outside what I do" and no answer call. If the gate fails, the reply is "No answer".
3. The answer model (Claude Haiku 5.5 in Microsoft Foundry) gets the rules from DESIGN.md section 9 and the passages from content.json, and returns structured JSON: the tag and passage ids first, then the answer. The AI SDK reads the unfinished JSON while it streams, so the passages are checked before any of the answer is sent.
   The gate and the answer model share one deadline of 32 seconds from when the request arrives.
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

Settings (environment variables of the Container App, or `api/.env` locally):

| Setting | Default | What |
|---|---|---|
| `CHAT_ENABLED` | off | Kill switch. The chat answers only when this is `true`; otherwise `/api/chat` returns 503 and the CV keeps working |
| `ANTHROPIC_FOUNDRY_RESOURCE` | | Foundry resource name (or `ANTHROPIC_FOUNDRY_BASE_URL`) |
| `ANTHROPIC_FOUNDRY_API_KEY` | | Foundry key for the answer model. Without it the API signs in with its managed identity (or `az login` locally) |
| `ANSWER_MODEL` | `claude-haiku-5-5` | Deployment name of the answer model |
| `ANSWER_EFFORT` | `medium` | `low`, `medium` or `high` |
| `ANSWER_MAX_TOKENS` | `3000` | Answer length cap, with room for a job match |
| `DECISION_ENDPOINT` | | Foundry resource endpoint, `https://<resource>.services.ai.azure.com` |
| `DECISION_API_KEY` | | Foundry key for the gate |
| `DECISION_DEPLOYMENT` | `Decision-1.1` | Deployment name of the gate model |
| `GATE_ENABLED` | `true` | `false` skips the gate |
| `GATE_ON_TOPIC_MIN` / `GATE_FOLLOW_UP_MIN` | `0.15` / `0.5` | A message passes when either is reached... |
| `GATE_MIXED_MAX` / `GATE_ABUSE_MAX` / `GATE_MANIPULATION_MAX` | `0.5` / `0.5` / `0.8` | ...and all three stay below these |
| `MAX_MESSAGE_CHARS` | `12000` | Longest message, with room for a pasted vacancy |
| `MAX_HISTORY_TURNS` | `6` | Earlier turns the models get with each question |
| `STORAGE_ACCOUNT_URL` | | Table endpoint, `https://<account>.table.core.windows.net`, reached with the managed identity. Wins over the connection string |
| `STORAGE_CONNECTION_STRING` | | Storage account for the counters (`UseDevelopmentStorage=true` with Azurite locally) |
| `CHAT_SECRET` | | Long random string. Signs visit tokens and keys the IP hashes; changing it ends every visit |
| `TURNSTILE_SECRET_KEY` | | Cloudflare Turnstile secret key. Locally the test key `1x0000000000000000000000000000000AA` always passes |
| `VISIT_HOURS` | `12` | How long a visit token lasts (at most 48, the counters are kept two days) |
| `QUESTIONS_PER_VISIT` | `30` | Visit limit ("Limit reached") |
| `QUESTIONS_PER_IP_HOUR` / `QUESTIONS_PER_IP_DAY` | `40` / `100` | Per IP address, across visits |
| `QUESTIONS_PER_MINUTE` | `10` | Site-wide cap per minute, under Foundry's tokens-per-minute quota. One busy visitor can use it up for the others for a few minutes; accepted |
| `QUESTIONS_PER_DAY` | `1000` | Site-wide cap per UTC day |
| `DAILY_BUDGET_USD` | `0.5` | Site-wide spend per UTC day |
| `ANSWER_PRICE_INPUT_PER_MTOK` / `ANSWER_PRICE_OUTPUT_PER_MTOK` | `0.1` / `0.5` | Answer model prices in dollars per million tokens (Claude Haiku 5.5) |
| `GATE_PRICE_PER_CALL_USD` | `0` | Gate price per call, counted toward the budget |
| `QUESTION_RETENTION_DAYS` | `30` | How long the question log keeps a question |
| `ALLOWED_ORIGINS` | | Sites that may call the API from the browser, comma-separated. One `*` matches a single host label, e.g. `https://lemon-bush-0577d5b0f-*.eastus2.3.azurestaticapps.net` for the previews. Every site that matches may use the production API, so this relies on previews being built only for pull requests from this repository |
| `CLIENT_IP_HOP` | `2` | Where the client sits in `X-Forwarded-For`, from the end: 2 behind Static Web Apps, 1 behind Container Apps (set in the image) |

## Question log

Every question goes to the `questions` table in the same storage account, one partition per UTC day: the message, the reply's tag and text, cited passages, job-match requirements, the gate's scores, the cost in micro-dollars and the visit id. No IP address or name.

To read it:

```sh
STORAGE_CONNECTION_STRING='<connection string>' npm --prefix api run questions        # last 7 days
STORAGE_CONNECTION_STRING='<connection string>' npm --prefix api run questions -- 30  # last 30 days
```

Or open the table in the Azure portal (storage account, Storage browser, Tables).

Rows older than `QUESTION_RETENTION_DAYS` are deleted by `.github/workflows/purge-questions.yml` every night, together with counters and turns older than 2 days. It needs the repository secret `STORAGE_CONNECTION_STRING`. If you change `QUESTION_RETENTION_DAYS`, set the repository variable of the same name too. GitHub switches scheduled workflows off after 60 days without a commit (it emails first); re-enable it under Actions, or the 30-day deletion stops.

## Checks

```sh
npm run check   # lint, type check, tests (site and API), build
```

The Table storage code (counters, chat history) also runs against the Azurite emulator, in the checks workflow and locally:

```sh
npx -p azurite azurite-table --inMemoryPersistence &
STORAGE_CONNECTION_STRING=UseDevelopmentStorage=true npm --prefix api test
```

## Eval

`api/evals/cases.yaml` holds about 40 questions with expected outcomes: CV and not-in-CV questions, personal, money and family, Dutch and French, follow-ups, job match, pasted instructions, off-topic, abuse and manipulation. Run it after every change to the prompt, the gate or `content.json`:

```sh
npm --prefix api run eval                    # calls the gate and Haiku in Foundry; lists each failed case and why
npm --prefix api run eval -- -t vacancy      # only cases whose id matches
```

It reads the Foundry settings from the environment or `api/.env`, and skips the gate or the answer checks when that model isn't configured. Besides the expectations in the file, every answer goes to a judge (`EVAL_JUDGE_MODEL`, default `ANSWER_MODEL`) that lists claims the content doesn't support. `npm test` checks the cases themselves against `content.json` without keys.

The "Eval (live models)" workflow (`.github/workflows/eval.yml`) runs the same thing on GitHub with the Foundry secrets: on a pull request that touches the prompt, the answer or gate code, the content or the cases, and from the "Run workflow" button. It takes about twelve minutes, because the calls are spaced to stay under Foundry's limit of 50,000 input tokens a minute (`EVAL_CALL_GAP_MS`, default 8000). A call that still gets a 429 waits a minute and tries again, twice at most.

## Pull requests

Every pull request runs `.github/workflows/checks.yml` (lint, type check, tests, build) and gets a review from Claude (`.github/workflows/claude-review.yml`), left as comments on the pull request. Merge only pull requests whose checks pass.

## Deploy

A push to `main` deploys the site to Azure Static Web Apps (free plan, `.github/workflows/deploy.yml`) and the API to its Container App (`.github/workflows/api-container.yml`). Each pull request gets its own site preview, removed when the pull request closes; previews call the production API. The site build reads the repository variables `API_URL` (the API's address, also added to the CSP's `connect-src`) and `TURNSTILE_SITE_KEY`, and the secret `AZURE_STATIC_WEB_APPS_API_TOKEN`.

### Running the API in Container Apps

The API runs as a container (`api/Dockerfile`), in Sweden Central next to Foundry. `.github/workflows/api-container.yml` builds the image on every pull request, pushes it to `ghcr.io/jenscocquyt/ask-cv-api` from `main`, and rolls it out once the repository variable `CONTAINER_APP_NAME` is set. One-time setup:

1. Create the resource group and deploy the app with the chat off:
   ```sh
   az group create --name ask-cv-api --location swedencentral
   az deployment group create --resource-group ask-cv-api --template-file infra/container-app.bicep \
     --parameters image=ghcr.io/jenscocquyt/ask-cv-api:latest allowedOrigins='https://<your site>,https://<site name>-*.<region>.<n>.azurestaticapps.net' \
       decisionEndpoint=https://ask-cv-resource.services.ai.azure.com decisionApiKey=<key> chatSecret=<CHAT_SECRET> turnstileSecretKey=<key>
   ```
   The image must exist first (merge to `main` once) and be public: in the package settings on GitHub, set its visibility to Public. It holds no secrets.
2. Give the GitHub OIDC app Contributor on the new resource group, and set the repository variables `CONTAINER_APP_NAME=ask-cv-api` and `CONTAINER_APP_RESOURCE_GROUP=ask-cv-api`.
3. Check `<apiUrl>/api/health` (the deployment prints `apiUrl`).
4. Check where the client sits in `X-Forwarded-For`: set `LOG_FORWARDED_FOR=true` on the app, send `curl -X POST <apiUrl>/api/visit -H 'X-Forwarded-For: 6.6.6.6' -d '{}'`, and find the logged header. Your own address must be the last entry (`CLIENT_IP_HOP=1`); if not, set `CLIENT_IP_HOP` to its position from the end. Remove the setting again, then redeploy with `chatEnabled=true`.
5. Set the repository variable `API_URL` to `apiUrl`, and point the `STORAGE_CONNECTION_STRING` secret (used by the nightly purge) at the new storage account.

Ingress cuts a request at 240 seconds, not 45. `minReplicas` defaults to 0: the app scales to zero, and the first request after idle waited 53 seconds when measured (2026-12-04), almost all of it Azure starting and routing to the container; the warm-up ping on page load can't cover that. `minReplicas=1` keeps one replica warm, billed at the idle rate (about $4 a month).

### Running the API on Functions (Flex Consumption)

The same API also runs as an Azure Function on the Flex Consumption plan (`api/src/functions/index.ts` hands every `/api` route to the Hono app in `api/src/server.ts`). It scales to zero and is billed only while a request runs, which the monthly free grant covers for this site, while a container cold-starts in about 50 seconds unless a replica is kept warm. `.github/workflows/api-functions.yml` builds the package on every pull request and deploys it from `main` once the repository variable `FUNCTION_APP_NAME` is set. One-time setup, in the same resource group as the container:

1. Check that Flex Consumption runs in Sweden Central: `az functionapp list-flexconsumption-locations --query "[?name=='swedencentral']"`.
2. Deploy the app with the chat off and the header logging on:
   ```sh
   az deployment group create --resource-group ask-cv-api --template-file infra/function-app.bicep \
     --parameters allowedOrigins='https://<your site>,https://<site name>-*.<region>.<n>.azurestaticapps.net' \
       decisionEndpoint=https://ask-cv-resource.services.ai.azure.com decisionApiKey=<key> chatSecret=<CHAT_SECRET> turnstileSecretKey=<key> \
       logForwardedFor=true
   ```
3. Upload the code once: in `api`, run `npm ci && npm run build && npm prune --omit=dev`, zip `host.json`, `package.json`, `dist`, `content` and `node_modules`, then `az functionapp deployment source config-zip --resource-group ask-cv-api --name ask-cv-api --src api.zip`.
4. Check `<apiUrl>/api/health`, and where the client sits in `X-Forwarded-For` (as for the container: send a forged header and read the logged one). Redeploy step 2 with the right `clientIpHop`, `logForwardedFor=false` and `chatEnabled=true`.
5. Set the repository variables `FUNCTION_APP_NAME=ask-cv-api`, `FUNCTION_APP_RESOURCE_GROUP=ask-cv-api` and `API_URL=<apiUrl>`.

## License

The code is MIT licensed (`LICENSE`). The content about me (`docs/content.json`, the CV PDF and images) is not.
