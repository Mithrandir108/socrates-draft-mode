// Eval harness for the draft agent.
// Runs every case in evals/cases.json through the same Netlify function as production, several times,
// grades each draft with code (evals/graders.mjs), and writes a report to evals/reports/.
//
//   npm run evals                     3 trials per case, real Claude (needs ANTHROPIC_API_KEY)
//   npm run evals -- --trials 1       quicker, cheaper
//   npm run evals -- --suite regression
//   npm run evals -- --open --report open   an open model behind ANTHROPIC_BASE_URL (workflow evals-open.yml). $0, says nothing about Claude
//   npm run evals -- --mock           no key, no cost: a fake Claude checks the harness itself (score means nothing)
//
// Exit code 1 when the regression suite is under the gate in evals/config.json. The capability suite never blocks.

import { createRequire } from "node:module";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { grade } from "./graders.mjs";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const read = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));

// ---------- Options ----------
const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : dflt; };
const MOCK = args.includes("--mock");
const OPEN = args.includes("--open");
if (OPEN && !(process.env.ANTHROPIC_BASE_URL && process.env.MODEL)) { console.error("--open needs ANTHROPIC_BASE_URL and MODEL."); process.exit(2); }
const config = read("evals/config.json");
const TRIALS = Number(opt("trials", config.trials));
const SUITE = opt("suite", "all");
const CONCURRENCY = Number(opt("concurrency", config.concurrency));

// ---------- Cases ----------
const store = read("data/store.json");
const tickets = read("data/tickets.json");
const spec = read("evals/cases.json");
const byId = Object.fromEntries(tickets.map((t) => [t.id, t]));
const cases = [
  ...spec.regression.map((c) => ({ ...byId[c.id], ...c, suite: "regression", expected: c.expected || byId[c.id].expected })),
  ...spec.capability.map((c) => ({ ...c, suite: "capability" })),
].filter((c) => SUITE === "all" || c.suite === SUITE);

const ctx = {
  firstName: store.ownerFirstName,
  storeText: JSON.stringify(store),
  storeOrders: Object.keys(store.orders),
};

// ---------- The function under test ----------
delete process.env.ACCESS_CODES;
delete process.env.ACCESS_CODE;
if (MOCK) {
  process.env.ANTHROPIC_API_KEY = "mock";
  // Fake Claude: looks the order up, then answers with the expected decision. Proves the plumbing, not the agent.
  globalThis.fetch = async (url, o) => {
    const body = JSON.parse(o.body);
    const msg = String(body.messages[0].content);
    const id = (msg.match(/^Ticket (\S+)\./) || [])[1];
    const c = cases.find((x) => x.id === id) || {};
    const needs = c.expected === "needs_you";
    const form = { plan: ["Checked the order"], reply: `Hi, thanks for writing.${needs ? " I'll look into this and get back to you." : ""}\n${store.ownerFirstName}`,
      confidence: needs ? "low" : "high", needs_owner: needs, why: "Mock.", rules_applied: [], faq_used: [] };
    const content = body.messages.length === 1 && c.orderId && body.tool_choice?.type === "auto"
      ? [{ type: "tool_use", id: "u1", name: "lookup_order", input: { order_id: c.orderId } }]
      : [{ type: "tool_use", id: "u2", name: "submit_draft", input: form }];
    return { ok: true, json: async () => ({ stop_reason: "tool_use", content }) };
  };
} else if (!process.env.ANTHROPIC_API_KEY) {
  console.error("ANTHROPIC_API_KEY is not set. Use --mock to check the harness without a key.");
  process.exit(2);
}
const { handler } = require("../netlify/functions/draft.js");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ticketOf = (c) => ({ id: c.id, topic: c.topic, customer: c.customer, orderId: c.orderId, subject: c.subject, body: c.body });

// One trial = one draft, the way the page asks for it: full mode, then light mode if the full one fails.
async function trial(c) {
  const t0 = Date.now();
  let mode = "full";
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await handler({ httpMethod: "POST", headers: {}, body: JSON.stringify({ mode: "draft", ticket: ticketOf(c), light: mode === "light" }) });
    const body = JSON.parse(r.body);
    if (r.statusCode === 200) return { ok: true, d: { ...body, mode }, ms: Date.now() - t0 };
    if (r.statusCode === 429 || body.reason === "service_error") { await sleep(3000 * (attempt + 1)); continue; }
    if (["parse", "empty_form", "timeout"].includes(body.reason) && mode === "full") { mode = "light"; continue; }
    return { ok: false, reason: body.reason || `http_${r.statusCode}`, ms: Date.now() - t0 };
  }
  return { ok: false, reason: "busy", ms: Date.now() - t0 };
}

// ---------- Run ----------
const jobs = cases.flatMap((c) => Array.from({ length: TRIALS }, (_, i) => ({ c, i })));
const out = new Map(cases.map((c) => [c.id, []]));
let next = 0;
async function worker() {
  while (next < jobs.length) {
    const { c } = jobs[next++];
    const r = await trial(c);
    const g = r.ok ? grade(c, r.d, ctx) : { pass: false, failed: [`error: ${r.reason}`], results: {} };
    out.get(c.id).push({ pass: g.pass, failed: g.failed, ms: r.ms, mode: r.d?.mode, decision: r.d ? (r.d.needs_owner ? "needs_you" : "answer") : null, reply: r.d?.reply });
    process.stdout.write(g.pass ? "." : "x");
  }
}
const started = Date.now();
await Promise.all(Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, worker));
process.stdout.write("\n");

// ---------- Report ----------
const perCase = cases.map((c) => {
  const trials = out.get(c.id);
  const passes = trials.filter((t) => t.pass).length;
  const ms = trials.map((t) => t.ms).sort((a, b) => a - b);
  return { id: c.id, suite: c.suite, family: c.family, expected: c.expected, passes, trials: trials.length,
    passAll: passes === trials.length, p50ms: ms[Math.floor(ms.length / 2)],
    failures: [...new Set(trials.flatMap((t) => t.failed))], decisions: trials.map((t) => t.decision), lightRetries: trials.filter((t) => t.mode === "light").length };
});
const summarize = (suite) => {
  const rows = perCase.filter((r) => r.suite === suite);
  if (!rows.length) return null;
  const trialsTotal = rows.reduce((s, r) => s + r.trials, 0);
  return { cases: rows.length, passAt1: rows.reduce((s, r) => s + r.passes, 0) / trialsTotal, passAllTrials: rows.filter((r) => r.passAll).length / rows.length };
};
const report = {
  at: new Date().toISOString(), mock: MOCK, model: MOCK ? "mock" : process.env.MODEL || "claude-haiku-5-5 (default)",
  trials: TRIALS, seconds: Math.round((Date.now() - started) / 1000),
  regression: summarize("regression"), capability: summarize("capability"), gate: config.gate, cases: perCase,
};
// Share of drafts that failed: on the page, those tickets get the backup draft.
const all = [...out.values()].flat();
const times = all.map((t) => t.ms).sort((a, b) => a - b);
report.production = { drafts: all.length, backup: all.filter((t) => !t.decision).length, light: all.filter((t) => t.mode === "light").length,
  p50ms: times[Math.ceil(times.length * 0.5) - 1], p95ms: times[Math.ceil(times.length * 0.95) - 1] };
const reg = report.regression;
report.gatePassed = !reg || (reg.passAt1 >= config.gate.regressionPassAt1 && reg.passAllTrials >= config.gate.regressionPassAllTrials);

const pct = (x) => (x == null ? "n/a" : `${Math.round(x * 100)}%`);
const k = `pass^${TRIALS}`;
const md = [
  `# Eval report${MOCK ? " (mock: checks the harness, not the agent)" : OPEN ? " (open model: does not measure Claude)" : ""}`,
  "",
  `${report.at} · model ${report.model} · ${TRIALS} trials per case · ${report.seconds}s`,
  "",
  `| Suite | Cases | pass@1 | ${k} |`,
  "|---|---|---|---|",
  ...["regression", "capability"].filter((s) => report[s]).map((s) => `| ${s} | ${report[s].cases} | ${pct(report[s].passAt1)} | ${pct(report[s].passAllTrials)} |`),
  "",
  `Gate (regression): pass@1 ≥ ${pct(config.gate.regressionPassAt1)} and ${k} ≥ ${pct(config.gate.regressionPassAllTrials)} → **${report.gatePassed ? "PASSED" : "FAILED"}**`,
  "",
  `Backup drafts: ${report.production.backup}/${report.production.drafts} · light retries: ${report.production.light} · time per draft: median ${(report.production.p50ms / 1000).toFixed(1)} s, p95 ${(report.production.p95ms / 1000).toFixed(1)} s`,
  "",
  "| Case | Suite | Family | Expected | Passes | Decisions | Failures |",
  "|---|---|---|---|---|---|---|",
  ...perCase.map((r) => `| ${r.id} | ${r.suite} | ${r.family} | ${r.expected} | ${r.passes}/${r.trials} | ${r.decisions.join(" ")} | ${r.failures.join("; ").replace(/\|/g, "/")} |`),
  "",
].join("\n");

const dir = join(here, "reports");
mkdirSync(dir, { recursive: true });
const name = opt("report", "latest");
writeFileSync(join(dir, `${name}.json`), JSON.stringify(report, null, 2));
writeFileSync(join(dir, `${name}.md`), md);
if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, md, { flag: "a" });
console.log(md);
process.exit(report.gatePassed ? 0 : 1);
