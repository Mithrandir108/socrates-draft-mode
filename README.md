# Draft Mode

## What it is
Socrates Draft Mode is a prototype built for a Conversational AI Platform for eCommerce. A small store owner gets an AI agent that drafts replies to real-looking tickets. The owner **reviews** each draft and corrects it, **practices** with a dry run on all tickets, then **hands over** the topics the agent is ready for.

## Live demo
https://draft-mode-fnegre.netlify.app (access code on request)

## Build note
How it was built, checked and deployed, on one interactive page (light and dark):
https://draft-mode-fnegre.netlify.app/docs/build-note.html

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
- Front end: a single `index.html` (React 18, Tailwind and Babel from CDNs, no build step)
- Back end: Netlify Functions (Node), Claude API (default model `claude-haiku-5-5`, set with `MODEL`)
- Optional: Airtable to log events and keep rules
- Tests: Node's built-in test runner

## Repo structure
```
index.html              the whole app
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
```

## Data
Everything in `data/` is invented for the demo (fictional store "Trailbound Socks"):
- `store.json`: store profile, policies, orders, stock
- `tickets.json`: 15 customer tickets
- `faq.json`: 10 FAQ entries
- `resources.json`: 10 help links shown in the app
- `config.json`: value settings (time cost, agent cost, Ready threshold)

## Run locally & tests
Needs Node 18 or later.
```bash
npx netlify-cli dev
```
Set `ANTHROPIC_API_KEY` (and optionally `ACCESS_CODES`, `MODEL`) in your environment. Without a key the app falls back to the sample drafts in `data/tickets.json`.
```bash
node --test tests/*.test.js
```
45 tests, no network needed (Claude is faked).

## Known limits
- Nothing is sent to customers and nothing is stored on a server by default.
- No connection to a help desk or Shopify: orders, stock and policies come from `data/`.
- Platform model: the help desk resources, pricing reference and vocabulary come from Gorgias's public web content.
- Progress, drafts and rules live in the browser (localStorage). Clearing it starts over.
