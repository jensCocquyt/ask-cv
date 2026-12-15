# Ask Jens

My portfolio and CV site, with an AI assistant that answers visitors' questions about my work, using only what is in my CV.

**Live:** https://jenscocquyt.dev

## What it does

- A one-page CV, rendered from a single content file (`docs/content.json`).
- A chat panel where visitors ask about me. Answers stream in, and an answer that claims something from the CV is only shown once the passages it is based on check out.
- Paste a vacancy or a job link and the assistant checks each requirement against the CV: covered, partly covered, or not in the CV. No scores.
- "Send Jens this question" emails me a question the assistant can't answer.

## Stack

React 19, TypeScript and Vite for the site. The site on Azure Static Web Apps, the API (Node 22, Hono) as an Azure Function (Flex Consumption) in Sweden Central. Claude Haiku 5.5 in Microsoft Foundry, through the Vercel AI SDK. Azure Table storage and Cloudflare Turnstile. Vitest and Testing Library, GitHub Actions.

## Design choices

- **No retrieval.** The CV and notes are small (about 5,000 tokens), so every passage goes into one cached prompt. There is no vector store to keep in sync and no retrieval step that can miss a passage. Having every passage in context doesn't mean the model uses each relevant one; the eval checks that per case.
- **One model, one tool, no separate gate.** A job match goes through a `check_job_fit` tool; everything else is one Haiku call. Haiku tags off-topic, abusive and rule-changing messages as `outside`, and the chat then shows a fixed reply instead of the model's text. Visitor text is quoted and escaped as content, the reply format is fixed and every passage id is checked, so a prompt injection has little to work with in "From the CV" and "Personal" answers. The residual risk: "Not in the CV" and job-match text streams without a passage check, so a message that talks Haiku into answering anyway under those tags is shown. The same holds for the job-match list: a requirement's passage ids must exist, but its text and evidence come from a model that read the vacancy, so they are capped (ten requirements, 120 characters each), not checked. The live eval's injection and off-topic cases check for that. A Microsoft-Decision-1.1 classifier ran before Haiku until December 2026; the live eval showed Haiku handled every case it blocked, and it wrongly refused a real vacancy with injected text.
- **Grounding is checked in code, as far as code can.** The model returns the passage ids behind each answer, and a CV or personal answer without valid ids becomes "No answer" instead of a guess. Valid ids show where a claim should come from, not that the claim is right: that part is left to the prompt and measured by the live eval, where a second model flags claims the content doesn't support.
- **Abuse is capped.** Signed visit tokens, per-visit, per-IP and site-wide limits, and a daily dollar budget are checked before any model call. IP addresses are only stored as a keyed hash.
- **One content file.** The CV page and the assistant both read `docs/content.json`, so they can't drift apart.

## Known limitations

- Answers come from a language model and can still be wrong: the live eval passes every behaviour check, but its wording score sits around 96%, not 100%.
- "Not in the CV" and job-match text isn't checked against passages (see above), and the job-match list's evidence is one model's reading of the vacancy.
- LinkedIn sometimes refuses the server (likely rate limits), Indeed and Glassdoor always do. The assistant then asks for the main requirements instead.
- The first question after a quiet spell waits for a cold start of a few seconds.

## How it was built

I built it with Claude Code. I wrote the spec in `docs/DESIGN.md` (design and assistant behaviour), chose the architecture and stack, decided what each change had to do and reviewed every change; Claude Code wrote most of the code, so many commits are authored by Claude. The live eval in `api/evals/` is how I check that a prompt or model change doesn't make the answers worse.

## Layout

| Path | What |
|---|---|
| `src/` | React app (Vite, TypeScript) |
| `api/` | The API (Node 22, TypeScript). `src/server.ts` is the Hono app, `src/http/` its routes and middleware, `src/chat/` the chat itself; `src/functions/index.ts` runs the app as one Azure Function |
| `infra/function-app.bicep` | The Function App, its plan, logs, storage and role assignments |
| `public/staticwebapp.config.json` | Routing and headers for Azure Static Web Apps |
| `docs/DESIGN.md` | Source of truth for design and behaviour |
| `docs/content.json` | The only approved content about me, read by both the CV page and the assistant |
| `src/styles/tokens.css` | Design tokens; every colour and size goes through these |
| `.github/workflows/` | Checks, live eval, deploys and the nightly purge |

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

`npm run check` runs lint, format check, type check, tests and build; `npm run format` applies Prettier. `npm --prefix api run eval` runs the live eval (77 cases, against Haiku in Foundry).

API details, settings, the question log, the eval, deploys and the one-time Azure setup are in [docs/operations.md](docs/operations.md).

## License

The code is MIT licensed (`LICENSE`). The content about me (`docs/content.json`, the CV PDF and images) is not.
