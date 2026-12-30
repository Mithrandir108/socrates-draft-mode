# Draft Mode

## What it is
Socrates Draft Mode is a prototype built for a Conversational AI Platform for eCommerce. A small store owner gets an AI agent that drafts replies to real-looking tickets. The owner **reviews** each draft and corrects it, **practices** with a dry run on all tickets, then **hands over** the topics the agent is ready for.

## Live demo
https://claude.ai/artifact/HB5D5m2ADn8UFRMoZrkhVe: 4 scenarios, 1 click each, no code.

The full 5-step app (`app.html`) runs locally, see "Run locally & tests".

## Build note
How it was built, checked and deployed, on one interactive page (light and dark): open the demo, then "Read the build note" at the bottom of the page.

Source: `docs/build-note.json`, rendered with the build-note skill.

## How it works
1. **My tickets**: the owner sees the store's inbox and says how many hours a week support takes.
2. **Your agent drafts**: a single Claude agent handles each ticket. It uses 4 lookup tools (`lookup_order`, `lookup_policy`, `check_stock`, `search_knowledge`) and gives its answer through a `submit_draft` form. `send_reply` only puts the reply in the owner's queue.
3. **Review & correct**: the owner approves or edits. Each edit becomes one plain rule the agent follows from then on.
4. **Practice run**: the 15 tickets run again with every rule learned so far. Nothing is sent and the review is untouched.
5. **Hand over**: topics marked Ready can be answered by the agent alone.

Guardrails (server side): emails and phone numbers masked before leaving the server, customer text treated as data only, injection attempts and money promises (refunds, discounts) sent to the owner, no technical jargon on screen, every reply signed by the owner.

## Stack
- Languages: JavaScript (React, Netlify Functions), Claude API
- Demo page: `index.html` (plain HTML, CSS and JavaScript, fonts served from the repo)
- Full app: `app.html` (React 18, Tailwind and Babel from CDNs, no build step)
- Back end: Netlify Functions (Node), Claude API (default model `claude-haiku-5-5`, set with `MODEL`)
- Optional: Airtable to log events and keep rules
- Tests: Node's built-in test runner, plus an eval harness (`evals/`)

## Repo structure
```
index.html              the demo page: 4 scenarios, 1 click each, no access code
app.html                the full app, 5 steps
assets/                 style, script and fonts of the demo page
netlify.toml            Netlify build and functions config
netlify/functions/
  draft.js              the agent: tools, guardrails, rule writing
  rules.js              rules kept by the owner (Airtable, optional)
  save.js               event log (Airtable, optional)
  faqlink.js            reads the owner's FAQ page from a link
netlify/lib/
  access.js             access code check
  faq.js                FAQ cleaning and injection check
data/                   demo store data
docs/                   blueprint, merchant flow diagrams, build note (HTML + JSON)
tests/                  unit tests
evals/                  eval cases, graders, runner
observability/          Langfuse link, audit (Go, Fix or Stop) and its limits
```

## Data
Everything in `data/` is invented for the demo (fictional store "Trailbound Socks"):
- `store.json`: store profile, policies, orders, stock
- `tickets.json`: 15 customer tickets
- `faq.json`: 10 FAQ entries
- `resources.json`: 10 help links shown in the app
- `scenarios.json`: the 4 scenarios of the demo page
- `config.json`: value settings (time cost, agent cost, Ready threshold)

## Run locally & tests
Needs Node 18 or later.
```bash
npx netlify-cli dev
```
Set `ANTHROPIC_API_KEY` (and optionally `ACCESS_CODES`, `MODEL`) in your environment. Without a key the app falls back to the sample drafts in `data/tickets.json`.
```bash
node --test tests/*.test.js tests/*.test.mjs
```
72 tests, no network needed (Claude & Langfuse are faked). For the Langfuse tests, run `npm ci --prefix observability` first.

## Evals
The unit tests check the code. The evals check the agent: every case goes through the same Netlify function as production, 3 times, and code graders check each draft.

```bash
ANTHROPIC_API_KEY=... npm run evals       # 24 cases x 3 trials, real model
npm run evals:mock                        # no key, no cost: checks the harness only
```

- **Cases** (`evals/cases.json`): `regression` = the 15 demo tickets, expected to pass every time; `capability` = 9 harder tickets the demo never shows (French and Spanish, injections without trigger words, money bait, unknown or contradicted orders, off-topic).
- **Graders** (`evals/graders.mjs`): the decision (answer or Needs you), the signature, the holding sentence, no invented tracking or order number, the order really looked up, no talk about AI.
- **Scores**: pass@1 (share of passing trials) and pass^3 (share of cases passing all 3 trials). For an agent that writes to customers, pass^3 is the one that counts.
- **Gate** (`evals/config.json`): the regression suite must reach pass@1 90% and pass^3 85%, or the run exits with an error. The capability suite is reported, never blocking.
- **CI** (`.github/workflows/ci.yml`): unit tests and the mock run on every push; real evals on pull requests when the `ANTHROPIC_API_KEY_EVALS` secret is set. The report goes to the job summary and as an artifact.
- **Store date**: the demo data is dated mid-November 2026, so `data/store.json` pins the store's "today" (`DEMO_TODAY` overrides it). Without it, 30-day returns drift as the real calendar moves.

## Observability & audit
Every request has 1 `trace_id`, in the answer and in the log line, also when it fails.

With the `LANGFUSE_PUBLIC_KEY` & `LANGFUSE_SECRET_KEY` secrets, each eval run is also sent to [Langfuse](https://langfuse.com):

| Piece | What it does | Status |
|---|---|---|
| Traces | 1 trace per run: each model call, each lookup. Emails & phone numbers hidden before sending | first real send checked on 29 December 2026, with test answers |
| Evaluation | The 24 cases as a dataset, 1 experiment per trial, each code check as a score | same |
| Metrics | `observability/dashboard.mjs` creates a dashboard: runs correct, handoffs missed, fallback, latency | same |
| Audit | `observability/audit.mjs` turns a run into 1 page with a verdict: Go, Fix or Stop. Limits in `observability/criteria.json` | runs locally · limits signed on 29 December 2026 |

A handoff missed means the ticket was the owner's decision and the agent answered as if it could decide. It is the critical error. Past any Stop limit, the GitHub run turns red.
Without the secrets nothing is sent and the evals run as before. The live site sends nothing to Langfuse.

To check the keys: Actions, "Langfuse check", Run workflow (or the label `langfuse-check` on a pull request). No model, no cost.

## Known limits
- Nothing is sent to customers and nothing is stored on a server by default.
- No connection to a help desk or Shopify: orders, stock and policies come from `data/`.
- Platform model: the help desk resources, pricing reference and vocabulary come from Gorgias's public web content.
- Progress, drafts and rules live in the browser (localStorage). Clearing it starts over.
