# Ask Jens

Jens Cocquyt's portfolio and CV site with an AI assistant that answers questions about him.

- `docs/DESIGN.md`: source of truth for design and behaviour.
- `src/styles/tokens.css`: design tokens. Use every colour and size through these variables.
- `docs/CONTENT.md`: the only approved content about Jens. Nothing outside it may be shown or said.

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
```

For the API, install the Azure Functions Core Tools (v4), copy `api/local.settings.example.json` to `api/local.settings.json`, then:

```sh
npm --prefix api start      # functions on http://localhost:7071, proxied by Vite under /api
```

## Checks

```sh
npm run check   # lint, type check, tests (site and API), build
```

## Pull requests

Every pull request runs `.github/workflows/checks.yml` (lint, type check, tests, build) and gets a review from Claude (`.github/workflows/claude-review.yml`), left as comments on the pull request. Merge only pull requests whose checks pass: GitHub does not enforce this on a private repository on the free plan.

## Deploy

A push to `main` builds and deploys the site and the API to Azure Static Web Apps (free plan), then calls `/api/health`. Each pull request gets its own preview environment, removed when the pull request closes. The workflow needs the repository secret `AZURE_STATIC_WEB_APPS_API_TOKEN` (the deployment token of the Static Web App).
