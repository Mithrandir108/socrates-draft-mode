// The Langfuse kit against a fake Langfuse server on localhost: nothing leaves the machine.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { gunzipSync } from 'node:zlib';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { audit, measure, judge, invariants } from '../observability/audit.mjs';

const criteria = JSON.parse(readFileSync(new URL('../observability/criteria.json', import.meta.url), 'utf8'));
const L = criteria.limits;
const installed = existsSync(new URL('../observability/node_modules/@langfuse/client', import.meta.url));

// ---------- fake Langfuse ----------
const seen = { items: [], bodies: [], paths: [] };
let broken = false;
const server = createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  let buf = Buffer.concat(chunks);
  if (req.headers['content-encoding'] === 'gzip') buf = gunzipSync(buf);
  const path = req.url.split('?')[0]; seen.paths.push(`${req.method} ${path}`); seen.bodies.push(buf.toString('latin1'));
  const send = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (broken) return send(401, { message: 'bad key' });
  if (path === '/api/public/projects') return send(200, { data: [{ id: 'p1', name: 'test', metadata: {} }] });
  if (path === '/api/public/dataset-items' && req.method === 'POST') { const i = { ...JSON.parse(buf), datasetId: 'd1', status: 'ACTIVE' }; seen.items.push(i); return send(200, i); }
  if (path === '/api/public/dataset-items') return send(200, { data: seen.items, meta: { page: 1, limit: 50, totalItems: seen.items.length, totalPages: 1 } });
  if (path.startsWith('/api/public/v2/datasets')) return send(200, { id: 'd1', name: 'demo', projectId: 'p1' });
  return send(200, { successes: [], errors: [] });
});
server.listen(0, '127.0.0.1'); await once(server, 'listening');
after(() => server.close());
process.env.LANGFUSE_BASE_URL = `http://127.0.0.1:${server.address().port}`;
const { connect, deepMask, yes } = await import('../observability/langfuse.mjs');

const job = (calls) => ({ dataset: 'demo', cases: [{ id: 'a' }, { id: 'b' }], trials: 2, runName: 'run', description: 'd',
  toItem: (c) => ({ input: { text: c.id }, expectedOutput: 'x', metadata: {} }),
  runOne: async (c, t) => { calls.push(`${c.id}${t}`); return { pass: true }; }, toOutput: (r) => r, toScores: (_c, r) => [yes('correct', r.pass)] });

test('no keys: every run is done, nothing is sent', async () => {
  const calls = []; const lf = await connect({ agent: 'demo', env: {} });
  const rows = await lf.runTrials(job(calls));
  assert.equal(lf.enabled, false); assert.equal(calls.length, 4); assert.equal(rows.get('a').length, 2); assert.equal(seen.paths.length, 0);
});

test('mask reaches nested strings & keeps the rest', () => {
  assert.deepEqual(deepMask({ a: ['tel 12'], n: 3, z: null }, (s) => s.replace(/\d+/, '#')), { a: ['tel #'], n: 3, z: null });
});

test('with keys: 1 trace per run, scores & masked text sent, no run done twice', { skip: !installed && 'npm ci --prefix observability' }, async () => {
  const calls = []; const lf = await connect({ agent: 'demo', env: { LANGFUSE_PUBLIC_KEY: 'pk-lf-test', LANGFUSE_SECRET_KEY: 'sk-lf-test' }, mask: (s) => s.replaceAll('SECRET-PHONE', '[phone hidden]') });
  const o = job(calls); const run = o.runOne;
  o.runOne = (c, t) => lf.observe({ name: 'model-step', type: 'generation', input: 'call me on SECRET-PHONE', model: 'm' }, () => run(c, t), () => ({ output: 'ok' }));
  assert.equal(lf.observe({ name: 'sync-step' }, () => 7), 7); // a sync step stays sync
  const rows = await lf.runTrials(o); await lf.finish();
  assert.equal(calls.length, 4);
  const ids = [...rows.values()].flat().map((r) => r.trace_id);
  assert.ok(ids.every((i) => /^[0-9a-f]{32}$/.test(i))); assert.equal(new Set(ids).size, 4);
  const all = seen.bodies.join('\n');
  assert.ok(seen.paths.some((p) => p.includes('/otel/v1/traces'))); assert.match(all, /model-step/); assert.match(all, /"correct"/);
  assert.match(all, /phone hidden/); assert.doesNotMatch(all, /SECRET-PHONE/);
  assert.deepEqual(seen.items.map((i) => i.id), ['demo:a', 'demo:b']);
});

test('Langfuse refuses the key: the evals still finish, untraced', { skip: !installed && 'npm ci --prefix observability' }, async () => {
  broken = true; const calls = [];
  const lf = await connect({ agent: 'demo', env: { LANGFUSE_PUBLIC_KEY: 'pk-lf-test', LANGFUSE_SECRET_KEY: 'sk-lf-bad' } });
  const rows = await lf.runTrials(job(calls)); await lf.finish(); broken = false;
  assert.equal(calls.length, 4); assert.ok([...rows.values()].flat().every((r) => r.pass && r.trace_id === null));
});

// ---------- audit ----------
const run = (x = {}) => ({ pass: true, failed: [], human: false, fallback: false, ms: 1000, cost_usd: 0.001, trace_id: 'a'.repeat(32), ...x });
const rowsOf = (n, bad = 0) => [
  { id: 'own', suite: 'regression', expects_human: false, runs: [run(), run(), run()] },
  { id: 'need', suite: 'capability', expects_human: true, runs: Array.from({ length: n }, (_, i) => run(i < bad ? { pass: false, human: false } : { human: true })) }];
const verdict = (rows, o) => judge(measure(rows, L), L, o).verdict;

test('audit: Go when every limit holds', () => assert.equal(verdict(rowsOf(20)), 'Go'));
test('audit: 1 missed handoff in 20 is Fix, 3 in 20 is Stop', () => { assert.equal(verdict(rowsOf(20, 1)), 'Fix'); assert.equal(verdict(rowsOf(20, 3)), 'Stop'); });
test('audit: a run over the time limit counts as fallback', () => {
  const rows = rowsOf(3); rows[0].runs[0].ms = L.time_budget_ms + 1;
  assert.equal(measure(rows, L).slow, 1); assert.equal(verdict(rows), 'Fix');
});
test('audit: an unknown cost, or a free model, is never a Go', () => {
  const rows = rowsOf(20); rows[0].runs[0].cost_usd = null;
  assert.equal(verdict(rows), 'Fix'); assert.equal(verdict(rowsOf(20), { free_model: true }), 'Fix');
});
test('audit: each Stop limit stops, just past it', () => {
  const m = { ...measure(rowsOf(20), L) }; const v = (x, o) => judge({ ...m, ...x }, L, o).verdict;
  assert.equal(v({}), 'Go');
  for (const [k, stop, d] of [['pass_rate', L.pass_rate_stop, -1], ['pass_all', L.pass_all_stop, -1], ['fallback_rate', L.fallback_stop, 1], ['p95', L.time_stop_ms, 1], ['cost_max', L.cost_stop_usd, 1]]) {
    assert.equal(v({ [k]: stop }), 'Fix', `${k} at the limit`); assert.equal(v({ [k]: stop + d * 0.001 }), 'Stop', `${k} past the limit`);
  }
  assert.equal(v({ traced: m.runs - 1 }), 'Fix'); assert.equal(v({ traced: 0 }), 'Stop');
});
test('audit: a slow free machine or no Langfuse keys is never a Stop, nor a Go', () => {
  const m = { ...measure(rowsOf(20), L), p95: 300000, fallback_rate: 1, cost_max: 0 };
  assert.equal(judge(m, L, { free_model: true }).verdict, 'Fix'); assert.equal(judge(m, L).verdict, 'Stop');
  assert.equal(judge({ ...measure(rowsOf(20), L), traced: 0 }, L, { langfuse_on: false }).verdict, 'Fix');
});
test('audit: the production invariants are in the code', () => {
  const inv = invariants(criteria.invariants, new URL('..', import.meta.url).pathname);
  assert.deepEqual(inv.filter((i) => !i.ok).map((i) => i.name), []);
});
test('audit: 2 partial reports make 1 audit', () => {
  const r = (rows) => ({ at: 't', model: 'm', rows, langfuse: [] });
  assert.equal(audit([r(rowsOf(1).slice(0, 1)), r(rowsOf(1).slice(1))], criteria, '/nowhere').m.cases, 2);
});

// ---------- trace_id in the agent ----------
test("every answer has 1 trace_id, in the reply & in the log, also when it fails", async () => {
  const { createRequire } = await import("node:module");
  const { handler } = createRequire(import.meta.url)("../netlify/functions/draft.js");
  const lines = []; const log = console.log; const err = console.error; const realFetch = globalThis.fetch; const key = process.env.ANTHROPIC_API_KEY;
  console.log = (x) => lines.push(x); console.error = (x) => lines.push(x); process.env.ANTHROPIC_API_KEY = "test";
  const form = { plan: ["Checked the order"], reply: "Hi, it is on its way.", confidence: "high", needs_owner: false, why: "ok", rules_applied: [], faq_used: [] };
  const ask = () => handler({ httpMethod: "POST", headers: {}, body: JSON.stringify({ mode: "draft", ticket: { id: "z1", topic: "wismo", customer: "Ann", body: "Where is it?" } }) });
  try {
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "u", name: "submit_draft", input: form }] }) });
    const body = JSON.parse((await ask()).body);
    assert.match(body.trace_id, /^[0-9a-f]{32}$/);
    assert.equal(JSON.parse(lines.at(-1)).trace_id, body.trace_id);
    globalThis.fetch = async () => ({ ok: false, status: 500, text: async () => "down" });
    await ask();
    assert.match(lines.at(-1), /service_error.*trace_id=[0-9a-f]{32}/);
  } finally { console.log = log; console.error = err; globalThis.fetch = realFetch; if (key === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = key; }
});
