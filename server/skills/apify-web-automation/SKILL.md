---
name: apify-web-automation
description: Use Apify for web scraping, crawling, and automation via Actors (cloud runs, API, schedules, MCP). Use when the user needs structured data from websites, recurring crawls, site monitoring, or wants to connect Spyro to Apify Actors/Store.
---

# Apify (Web Scraping & Automation)

Apify is a cloud platform for web scraping, data extraction, and automation. Work runs as **Actors** (serverless programs) with a common `input -> run -> output` model.

- Site/docs: https://apify.com / https://docs.apify.com
- API: https://docs.apify.com/api

## When to use
- Extract structured data from websites (products, listings, leads, posts, etc.).
- Run an existing Store Actor instead of writing a scraper from scratch.
- Schedule recurring crawls/monitoring.
- Connect web data into workflows (webhooks, Make/Zapier/n8n, API).
- Expose Apify tools to an agent via MCP.

## Core concepts
- **Actor**: program that takes JSON input, runs in Apify cloud, stores results in datasets/key-value stores.
- **Store**: marketplace of ready Actors (e.g., site-specific scrapers).
- **Run**: one execution; has logs, status, dataset output.
- **Dataset / KV store / Request queue**: run outputs and crawl state.

## Quick start (API)
```bash
# Run an Actor (example pattern) - requires APIFY_TOKEN
curl -X POST "https://api.apify.com/v2/acts/<ACTOR_ID>/runs?token=$APIFY_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"startUrls":[{"url":"https://example.com"}]}'
```
Then fetch dataset items:
```bash
curl "https://api.apify.com/v2/acts/<ACTOR_ID>/runs/last/dataset/items?token=$APIFY_TOKEN"
```
Use the Actor's input schema from its Store page; do not guess fields.

## MCP / agent integration
Apify provides an MCP server/integration so agents can discover and run Actors as tools.
- Prefer MCP when the user wants Spyro/agent-driven scraping.
- Configure with `APIFY_TOKEN` in env (never hardcode). Add via Spyro MCP manager.

Example config shape (verify exact package/command in Apify docs):
```json
{
  "mcpServers": {
    "apify": {
      "command": "npx",
      "args": ["-y", "@apify/actors-mcp-server"],
      "env": { "APIFY_TOKEN": "<token>" }
    }
  }
}
```

## Building a custom Actor
- Use Apify SDK (Node.js/Python) / Crawlee when a Store Actor doesn't fit.
- Define clear input schema; output clean JSON records.
- Respect target sites' terms/robots and legal constraints.

## Spyro integration notes
- Store `APIFY_TOKEN` as a secret/env var, never in code or commits.
- For one-off extraction, prefer running an existing Store Actor and pulling dataset JSON.
- For pipelines, use webhooks/schedules; keep runs idempotent.
- Log run IDs and dataset IDs so results are auditable.

## Guardrails
- Only scrape data the user is authorized to access; respect ToS, robots, and privacy law.
- Avoid aggressive rates; use Actor proxy/rate settings when needed.
- Never expose API tokens in logs/output. Redact secrets.