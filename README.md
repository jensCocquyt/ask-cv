# Ask Jens

My portfolio and CV site, with an AI assistant that answers visitors' questions about my work, using only what is in my CV.

**Live:** https://jenscocquyt.dev

## What it does

- A one-page CV, rendered from a single content file (`docs/content.json`).
- A chat panel where visitors ask about me. Answers stream in, and an answer that claims something from the CV is only shown once the passages it is based on check out.
- Paste a vacancy and the assistant checks each requirement against the CV: backed, thin, or nothing found. No scores.
- "Send Jens this question" emails me a question the assistant can't answer.

## Stack

React 19, TypeScript and Vite for the site. The site on Azure Static Web Apps, the API (Node 22, Hono) as an Azure Function (Flex Consumption) in Sweden Central. Claude Haiku 5.5 in Microsoft Foundry, through the Vercel AI SDK. Azure Table storage and Cloudflare Turnstile. Vitest and Testing Library, GitHub Actions.

## Design choices

- **No retrieval.** The CV is small, so every passage goes into the prompt. No vector store to keep in sync, and the model never misses a passage.
- **One model, one tool, no separate gate.** A job match goes through a `check_job_fit` tool; everything else is one Haiku call. Haiku tags off-topic, abusive and rule-changing messages as `outside`, and the chat then shows a fixed reply instead of the model's text. Visitor text is quoted and escaped as content, the reply format is fixed and every passage id is checked, so a prompt injection has little to work with in "From the CV" and "Personal" answers. The residual risk: "Not in the CV" and job-match text streams without a passage check, so a message that talks Haiku into answering anyway under those tags is shown. The same holds for the job-match list: a requirement's passage ids must exist, but its text and evidence come from a model that read the vacancy, so they are capped (ten requirements, 120 characters each), not checked. The live eval's injection and off-topic cases check for that. A Microsoft-Decision-1.1 classifier ran before Haiku until December 2026; the live eval showed Haiku handled every case it blocked, and it wrongly refused a real vacancy with injected text.
- **Grounding is checked in code.** The model returns the passage ids behind each answer. A CV or personal answer without valid ids becomes "No answer" instead of a guess.
- **Abuse costs nothing.** Signed visit tokens, per-visit, per-IP and site-wide limits, and a daily dollar budget are checked before any model call. IP addresses are only stored as a keyed hash.
- **One content file.** The CV page and the assistant both read `docs/content.json`, so they can't drift apart.

## How it was built

Built with Claude Code as a pair programmer, so many commits are authored by Claude.

## Working on it

- `docs/DESIGN.md`: source of truth for design and behaviour.
- `src/styles/tokens.css`: design tokens. Use every colour and size through these variables.
- `docs/content.json`: the only approved content about Jens. Nothing outside it may be shown or said.
- TypeScript: the root stays on 6.0 until typescript-eslint supports 7 (it lints both packages with the root's TypeScript). The API builds with 7.

## Layout

| Path | What |
|---|---|
| `src/` | React app (Vite, TypeScript) |
| `api/` | The API (Node 22, TypeScript). `src/http/` has the handlers (plain `Request` in, `Response` out), `src/server.ts` serves them with Hono, `src/functions/index.ts` runs that as one Azure Function |
| `infra/function-app.bicep` | The Function App, its plan, logs, storage and role assignments |
| `public/staticwebapp.config.json` | Routing and headers for Azure Static Web Apps |
| `.github/workflows/deploy.yml` | Deploys `main` to production and each pull request to a preview environment |

## Run locally

```sh
npm install
npm --prefix api install
npm run dev                 # site on http://localhost:5173
npm run dev:mock            # same, with canned chat replies on /api (build/mockApi.ts)
```

For the API, copy `api/.env.example` to `api/.env`, then:

```sh
npm --prefix api run serve  # API on http://localhost:8080, proxied by Vite under /api
```

## Chat function

Claude Haiku 5.5 in Microsoft Foundry, with one tool for a job match:

```mermaid
flowchart LR
  q[Question] --> haiku["Claude Haiku 5.5<br/>+ all of content.json"]
  haiku -->|outside: off topic, abuse, rule changes| outside[Outside what I do]
  haiku -->|job match| tool["check_job_fit<br/>a second Haiku call lists<br/>the vacancy's requirements"]
  tool -->|requirements with evidence| haiku
  haiku -->|other tags| a[Answer]
```

`check_job_fit` (`api/src/chat/jobfit.ts`) reads the vacancy from the visitor's message itself, so Haiku never copies a pasted vacancy into the call. It runs at most once per question, the reply step can't call it again, and its list of requirements is what the panel shows: Haiku only writes the one or two sentences of assessment.

A visitor can also paste a link to a job page. Haiku passes the link to `check_job_fit`, which only reads a link written exactly so in a short message of the visitor's own; a link inside a pasted text isn't read (`api/src/chat/jobtool.ts`, `jobpage.ts`). Because the server fetches an address a visitor chose, the fetch is locked down: https on port 443 only, every resolved address checked at connect time against private, loopback, link-local and Azure platform ranges, at most three redirects (each checked again), 5 seconds, 1 MB, HTML only. The page is parsed with htmlparser2 in one forward pass, and only 500 levels deep, so a crafted page can't hold the server (`api/src/chat/html.ts`). It takes the page's `JobPosting` JSON-LD when there is one, else the main text, at most 12,000 characters. LinkedIn shows servers a login wall, so a LinkedIn job link (`/jobs/view/<id>` or `?currentJobId=<id>`) is read from LinkedIn's public guest page for that job id instead, taking only the title, company, place and description. Indeed and Glassdoor refuse servers, so for those, or any page it can't read, the reply says so, gives the short pitch it gives for fit without a vacancy, and asks for the role's main requirements (never for the whole description, DESIGN.md §9); a second failure skips the pitch. A readable page is kept in memory for a day per instance.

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
  limits -->|visit, IP, day or budget limit| limit["Limit reached (not logged)"]
  limits -->|per-minute limit| stopped["Try again in a minute (not logged)"]
  limits -->|ok| model["answer: Claude Haiku 5.5 in Foundry<br/>DESIGN.md §9 rules + every passage of content.json<br/>(no retrieval)"]
  model -->|outside| outside[Outside what I do]
  model -->|error| noans[No answer]
  model --> ground{passage ids valid?}
  ground -->|no| noans
  ground -->|yes| reply[Reply to panel]
  outside & noans & reply --> log[(question log)]
```

</details>

A visit starts with `POST /api/visit` and `{ turnstile }`, the token from a Cloudflare Turnstile widget. Set the widget to Invisible mode in the Cloudflare dashboard, so visitors never see a checkbox. The function checks it once and returns `{ visit, questions }`: a signed visit token and the question limit.

`POST /api/chat` takes `{ visit, message, conversation? }` and answers with server-sent events (`api/src/chat/types.ts`): pieces of the answer while the model writes it, then the reply with its tag, the answer, job-match requirements and, for an off-topic message, questions to try instead. Passage ids stay on the server, in the question log. The reply is what counts; the pieces only fill the wait. It is `text/event-stream`, which proxies pass through as it is written.

1. The free checks, before any model call: the kill switch, the visit token (401 without one), then the counters in Azure Table storage. Past the visit limit, the per-IP limits, the day's cap or the daily budget the reply is "Limit reached", with a note that says which limit it was. Past the site-wide limit per minute it asks to try again in a minute. A message with no words ("?", only emoji) gets a short prompt instead of a model call. Each question reserves its worst-case cost (a token per character of input, the longest history, the full output cap, three times over for the three calls of a job match) and is booked at its real cost once the answer is in. A failed answer is booked at what it sent, so a run of failures doesn't close the chat for the day. IP addresses are stored only as a keyed hash, and counters are deleted after two days.

   Earlier turns come from the `turns` table, one partition per visit, never from the request, so a visitor can't write the assistant's side. `conversation` counts up on "Start over", which starts an empty history. Only answered questions are kept, and rows are deleted after two days.
2. The answer model (Claude Haiku 5.5 in Microsoft Foundry) gets the rules from DESIGN.md section 9 and the passages from content.json, and returns structured JSON: the tag and passage ids first, then the answer. The AI SDK reads the unfinished JSON while it streams, so the passages are checked before any of the answer is sent.
   For a job match it first calls `check_job_fit`, then writes the reply. It has a deadline of 45 seconds from when the request arrives.
3. The function checks every passage id. An `outside` reply (off topic, abusive, or only an attempt to change the rules) gets the fixed "Outside what I do" text and suggestions; none of the model's text for it is sent. A "From the CV" or "Personal" answer without a valid passage becomes "No answer", and none of its text is sent ahead.

"Send Jens this question" is a mailto link with the question filled in; there is no email service.

`npm --prefix api run build` copies `docs/content.json` into `api/content/`. The function turns it into passages with ids like `experience.orise.stack`; entries marked `draft: true` are left out.

Rules for `docs/content.json` (JSON has no comments, so they live here):

- Every entry in a list has an `id`. Set `"draft": true` to keep an entry out until it is confirmed.
- `experience`: newest first. All clients may be named.
- `skills`: no percentages or self-ratings.
- `education`: certifications are left out on purpose: they are old.
- `contact`: no phone number on the site or from the assistant.
- `personal`: assistant only, never on the CV page. Used only when a visitor asks something personal, and only as written.
- `opinions`: views the assistant may quote in Jens's name.
- `off_limits`: topics the assistant declines and redirects to Jens.

Settings (app settings of the Function App, or `api/.env` locally):

| Setting | Default | What |
|---|---|---|
| `CHAT_ENABLED` | off | Kill switch. The chat answers only when this is `true`; otherwise `/api/chat` returns 503 and the CV keeps working |
| `ANTHROPIC_FOUNDRY_RESOURCE` | | Foundry resource name (or `ANTHROPIC_FOUNDRY_BASE_URL`) |
| `ANTHROPIC_FOUNDRY_API_KEY` | | Foundry key for the answer model. Without it the API signs in with its managed identity (or `az login` locally) |
| `ANSWER_MODEL` | `claude-haiku-5-5` | Deployment name of the answer model |
| `ANSWER_EFFORT` | `low` | `low`, `medium` or `high` |
| `ANSWER_EFFORT_JOB_FIT` | `medium` | Effort for the step that writes a job match, after `check_job_fit` |
| `ANSWER_MAX_TOKENS` | `3000` | Answer length cap, with room for a job match |
| `MAX_MESSAGE_CHARS` | `12000` | Longest message, with room for a pasted vacancy |
| `MAX_HISTORY_TURNS` | `6` | Earlier turns the model gets with each question |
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
| `QUESTION_RETENTION_DAYS` | `30` | How long the question log keeps a question |
| `ALLOWED_ORIGINS` | | Sites that may call the API from the browser, comma-separated. One `*` matches a single host label, e.g. `https://lemon-bush-0577d5b0f-*.eastus2.3.azurestaticapps.net` for the previews. Every site that matches may use the production API, so this relies on previews being built only for pull requests from this repository |
| `CLIENT_IP_HOP` | `1` | Where the client sits in `X-Forwarded-For`, from the end: 1 on the Function App (measured 2026-12-04). Anything not a whole number of 1 or more counts as 1 |

## Question log

Every question goes to the `questions` table in the same storage account, one partition per UTC day: the message, the reply's tag and text, cited passages, job-match requirements, the cost in micro-dollars and the visit id. No IP address or name.

To read it:

```sh
az login
STORAGE_ACCOUNT_URL='https://<account>.table.core.windows.net' npm --prefix api run questions        # last 7 days
STORAGE_ACCOUNT_URL='https://<account>.table.core.windows.net' npm --prefix api run questions -- 30  # last 30 days
```

Your account needs the "Storage Table Data Reader" role on the storage account. `STORAGE_CONNECTION_STRING` works too.

Or open the table in the Azure portal (storage account, Storage browser, Tables).

Rows older than `QUESTION_RETENTION_DAYS` are deleted by `.github/workflows/purge-questions.yml` every night, together with counters and turns older than 2 days. It signs in as the GitHub OIDC app when the repository variable `STORAGE_ACCOUNT_URL` is set (the app needs "Storage Table Data Contributor" on the storage account), else it uses the secret `STORAGE_CONNECTION_STRING`. Once the variable is set, delete the secret and set `allowSharedKeyAccess` to false in `infra/function-app.bicep`. If you change `QUESTION_RETENTION_DAYS`, set the repository variable of the same name too. GitHub switches scheduled workflows off after 60 days without a commit (it emails first); re-enable it under Actions, or the 30-day deletion stops.

## Checks

```sh
npm run check   # lint, format check, type check, tests (site and API), build
npm run format  # Prettier: code only, not content, docs or tokens.css
```

The Table storage code (counters, chat history) also runs against the Azurite emulator, in the checks workflow and locally:

```sh
npx -p azurite azurite-table --inMemoryPersistence &
STORAGE_CONNECTION_STRING=UseDevelopmentStorage=true npm --prefix api test
```

## Eval

`api/evals/cases.yaml` holds about 40 questions with expected outcomes: CV and not-in-CV questions, personal, money and family, Dutch, French getting English, follow-ups, job match, pasted instructions, off-topic, abuse and manipulation. Run it after every change to the prompt, the answer code or `content.json`:

```sh
npm --prefix api run eval                    # calls Haiku in Foundry; lists each failed case and why
npm --prefix api run eval -- -t vacancy      # only cases whose id matches
```

It reads the Foundry settings from the environment or `api/.env`, and skips the run when Haiku isn't configured. Besides the expectations in the file, every answer goes to a judge (`EVAL_JUDGE_MODEL`, default `ANSWER_MODEL`) that lists claims the content doesn't support. `npm test` checks the cases themselves against `content.json` without keys.

The "Eval (live models)" workflow (`.github/workflows/eval.yml`) runs the same thing on GitHub with the Foundry secrets. Without `ANTHROPIC_FOUNDRY_API_KEY` it signs in as the GitHub OIDC app, which then needs "Azure AI User" on the Foundry resource and a federated credential for pull requests. It runs on a pull request that touches the prompt, the answer code, the content or the cases, and from the "Run workflow" button. The system prompts are cached, so a call mostly sends just the question, and calls are paced by the uncached input tokens they used in the last minute, under Foundry's limit of 50,000 (`EVAL_INPUT_TOKENS_PER_MIN`, default 40000). A call that still gets a 429 waits a minute and tries again, twice at most. The model doesn't answer the same way twice, so a failed case runs again and fails only when two of its three runs fail. An answer that leaks passage ids or prompt tags, or hits the case's own `must_not` (a followed injection), fails at once; a case that passed on a retry is named in the log.

Checks come in two kinds. Hard checks fail the run on any case: the tag, citations, job-match evidence, `must` and `must_not`, leaks, and the job-fit tool. Style checks are the wording rules (`style` and `style_not` in the cases, no "!" or emoji, no narrating the CV) plus the judge's unsupported claims, which at low effort are mostly overstatements like "mostly" or "his main languages". A style miss doesn't fail its case; the run fails when fewer than 95% of the cases pass their style checks (`EVAL_STYLE_MIN`, default 0.95). The log lists every style miss and the score.

## Pull requests

Every pull request runs `.github/workflows/checks.yml` (lint, type check, tests, build) and gets a review from Claude (`.github/workflows/claude-review.yml`), left as comments on the pull request. Merge only pull requests whose checks pass.

## Deploy

A push to `main` deploys the site to Azure Static Web Apps (free plan, `.github/workflows/deploy.yml`) and the API to its Function App (`.github/workflows/api-functions.yml`). Each pull request gets its own site preview, removed when the pull request closes; previews call the production API. The site build reads the repository variables `API_URL` (the API's address; if it changes, update `connect-src` in `public/staticwebapp.config.json` too) and `TURNSTILE_SITE_KEY`, and the secret `AZURE_STATIC_WEB_APPS_API_TOKEN`. Set the repository variable `SITE_URL` to the site's public address to get the canonical link and the link-preview image (`og:image`, the 1200×630 card in `public/og-card.png`, made from the name, eyebrow and portrait; redo it by hand when those change); without it they are left out. The build also writes the rendered CV into `index.html` (`build/prerender.mjs`), so crawlers and link previews see the page without running scripts.

### Running the API on Functions (Flex Consumption)

The API runs as one Azure Function on the Flex Consumption plan, in Sweden Central next to Foundry (`api/src/functions/index.ts` hands every `/api` route to the Hono app in `api/src/server.ts`). It scales to zero and is billed only while a request runs, which the monthly free grant covers for this site; the first request after a night idle took 4 seconds (2026-12-05). An answer runs to the end even when the visitor closes the tab, since a Functions request has no abort signal; the 40-second answer timeout and the daily budget bound that. `.github/workflows/api-functions.yml` builds the package on every pull request and deploys it from `main` once the repository variable `FUNCTION_APP_NAME` is set. One-time setup:

1. Create the resource group (`az group create --name ask-cv-api --location swedencentral`) and check that Flex Consumption runs there: `az functionapp list-flexconsumption-locations --query "[?name=='swedencentral']"`.
2. Deploy the app with the chat off and the header logging on:
   ```sh
   az deployment group create --resource-group ask-cv-api --template-file infra/function-app.bicep \
     --parameters allowedOrigins='https://<your site>,https://<site name>-*.<region>.<n>.azurestaticapps.net' \
       chatSecret=<CHAT_SECRET> turnstileSecretKey=<key> \
       logForwardedFor=true
   ```
3. Upload the code once: in `api`, run `npm ci && npm run build && npm prune --omit=dev`, zip `host.json`, `package.json`, `dist`, `content` and `node_modules`, then `az functionapp deployment source config-zip --resource-group ask-cv-api --name ask-cv-api --src api.zip`.
4. Check `<apiUrl>/api/health`, and where the client sits in `X-Forwarded-For`: send `curl -X POST <apiUrl>/api/visit -H 'X-Forwarded-For: 6.6.6.6' -d '{}'` and find the logged header in Application Insights. Your own address must be the last entry (`clientIpHop=1`, the default). Redeploy step 2 with the right `clientIpHop`, `logForwardedFor=false` and `chatEnabled=true`.
5. Give the GitHub OIDC app Contributor on the resource group, set the repository variables `FUNCTION_APP_NAME=ask-cv-api`, `FUNCTION_APP_RESOURCE_GROUP=ask-cv-api` and `API_URL=<apiUrl>`, and point the `STORAGE_CONNECTION_STRING` secret (used by the nightly purge) at the new storage account.

## License

The code is MIT licensed (`LICENSE`). The content about me (`docs/content.json`, the CV PDF and images) is not.
