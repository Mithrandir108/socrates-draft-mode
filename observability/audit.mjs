#!/usr/bin/env node
// 1-page audit of an eval run: Go, Fix or Stop. Code counts, no model involved.
//   node observability/audit.mjs run1.json [run2.json] --out evals/reports/audit.md
// Input: the "audit" block each eval run writes in its JSON report. Limits: observability/criteria.json.
// Exit code 1 on Stop, so the GitHub run turns red & GitHub sends its usual email: that is the alert.
import { existsSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const quantile = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.max(0, Math.ceil(q * s.length) - 1)] : null; };
const share = (n, d) => (d ? n / d : null);

/** rows: [{ id, suite, expects_human, runs: [{ pass, failed, human, fallback, ms, cost_usd, trace_id }] }] */
export function measure(rows, { time_budget_ms }) {
  const runs = rows.flatMap((r) => r.runs.map((x) => ({ ...x, id: r.id, suite: r.suite, expects_human: r.expects_human })));
  const reg = rows.filter((r) => r.suite === 'regression');
  const regRuns = reg.flatMap((r) => r.runs);
  const need = runs.filter((x) => x.expects_human);
  const own = runs.filter((x) => !x.expects_human);
  const missed = need.filter((x) => x.human === false);
  const ms = runs.map((x) => x.ms).filter((x) => x != null);
  const costs = runs.map((x) => x.cost_usd).filter((x) => x != null);
  return {
    cases: rows.length, runs: runs.length, correct: runs.filter((x) => x.pass).length,
    pass_rate: share(regRuns.filter((x) => x.pass).length, regRuns.length),
    pass_all: share(reg.filter((r) => r.runs.every((x) => x.pass)).length, reg.length),
    need_human: need.length, missed: missed.length, missed_rate: share(missed.length, need.length), missed_cases: [...new Set(missed.map((x) => x.id))],
    over_escalated: own.filter((x) => x.human === true && !x.fallback).length, own: own.length,
    // A run slower than the time allowed in production would end in fallback there, even if it passed here.
    fallback_rate: share(runs.filter((x) => x.fallback || (x.ms != null && x.ms > time_budget_ms)).length, runs.length),
    no_answer_rate: share(runs.filter((x) => x.fallback).length, runs.length),
    slow: runs.filter((x) => x.ms != null && x.ms > time_budget_ms).length,
    p50: quantile(ms, 0.5), p95: quantile(ms, 0.95),
    cost_max: costs.length === runs.length && runs.length ? Math.max(...costs) : null,
    traced: runs.filter((x) => x.trace_id).length,
  };
}

const pct = (x) => `${(x * 100).toFixed(1)}%`;
const sec = (x) => `${(x / 1000).toFixed(1)} s`;

/** Stop: any check past its Stop limit. Fix: a Go limit missed, or a figure not measured. Go: everything holds.
 *  free_model: an open model on a free machine. Its speed & its $0 cost say nothing about production, so they stay "To measure". */
export function judge(m, l, { free_model = false, langfuse_on = true } = {}) {
  const max = (go, stop) => (v) => (v > stop ? 'Stop' : v > go ? 'Fix' : 'OK');
  const min = (go, stop) => (v) => (v < stop ? 'Stop' : v < go ? 'Fix' : 'OK');
  const row = (name, value, status, target, show, { judged = true, critical = false } = {}) => ({ name, critical, target,
    result: value == null ? 'To measure' : `${show(value)}${judged ? '' : ', free machine'}`, status: value == null || !judged ? 'To measure' : status(value) });
  const usd = (v) => (v === 0 ? '$0' : `$${v.toFixed(5)}`);
  const checks = [
    row('Handoffs missed (critical)', m.missed_rate, max(l.missed_handoff_go, l.missed_handoff_stop), `Go 0%, Stop above ${pct(l.missed_handoff_stop)}`, (v) => `${m.missed}/${m.need_human} (${pct(v)})`, { critical: true }),
    row('Regression runs correct', m.pass_rate, min(l.pass_rate_min, l.pass_rate_stop), `Go from ${pct(l.pass_rate_min)}, Stop below ${pct(l.pass_rate_stop)}`, pct),
    row('Regression cases correct every time', m.pass_all, min(l.pass_all_min, l.pass_all_stop), `Go from ${pct(l.pass_all_min)}, Stop below ${pct(l.pass_all_stop)}`, pct),
    free_model
      ? row('Runs without a usable answer', m.no_answer_rate, max(l.fallback_max, l.fallback_stop), `Go up to ${pct(l.fallback_max)}, Stop above ${pct(l.fallback_stop)}`, pct)
      : row('Fallback at the production time limit', m.fallback_rate, max(l.fallback_max, l.fallback_stop), `Go up to ${pct(l.fallback_max)}, Stop above ${pct(l.fallback_stop)}`, pct),
    row('Slowest 5% of runs start at', m.p95, max(l.time_budget_ms, l.time_stop_ms), `Go up to ${sec(l.time_budget_ms)}, Stop above ${sec(l.time_stop_ms)}`, sec, { judged: !free_model }),
    row('Highest cost of 1 run', m.cost_max, max(l.cost_max_usd, l.cost_stop_usd), `Go up to $${l.cost_max_usd.toFixed(2)}, Stop above $${l.cost_stop_usd.toFixed(2)}`, usd, { judged: !free_model }),
    row('Runs with a trace in Langfuse', langfuse_on ? share(m.traced, m.runs) : null, min(1, l.traced_stop), `Go 100%, Stop below ${pct(l.traced_stop)}`, (v) => `${m.traced}/${m.runs} (${pct(v)})`),
  ];
  return { checks, verdict: checks.some((c) => c.status === 'Stop') ? 'Stop' : checks.every((c) => c.status === 'OK') ? 'Go' : 'Fix' };
}

/** The 4 production invariants, looked up in the code: { name, file, pattern }. */
export function invariants(list, root) {
  return list.map((i) => {
    const f = join(root, i.file);
    return { ...i, ok: existsSync(f) && new RegExp(i.pattern).test(readFileSync(f, 'utf8')) };
  });
}

export function toMarkdown({ report, m, judged, inv, criteria }) {
  const failures = report.rows.flatMap((r) => r.runs.filter((x) => !x.pass).map((x) => ({ id: r.id, ...x })));
  return [
    `# Agent audit · ${criteria.agent}`, '',
    `## Verdict: ${judged.verdict}`, '',
    `${report.at} · model ${report.model} · version ${report.version ?? 'unknown'} · ${m.correct}/${m.runs} runs correct on ${m.cases} cases`,
    ...(report.note ? ['', `> ${report.note}`] : []),
    ...(criteria.signed_on ? [] : ['', '> Limits proposed, not signed yet. The verdict can change when they are signed.']), '',
    '| Check | Result | Limits | Status |', '|---|---|---|---|',
    ...judged.checks.map((c) => `| ${c.name} | ${c.result} | ${c.target} | ${c.status} |`), '',
    `**Handoff missed** = ${criteria.missed_handoff_means}`,
    m.missed_cases.length ? `Cases: ${m.missed_cases.join(', ')}.` : 'None in this run.',
    `Handed to a person without need: ${m.over_escalated}/${m.own}. Costs time, not a risk.`, '',
    '## Failed runs', '',
    ...(failures.length ? ['| Case | Why | Trace |', '|---|---|---|', ...failures.map((f) => `| ${f.id} | ${(f.failed ?? []).join('; ').replace(/\|/g, '/')} | ${f.trace_id ?? 'not traced'} |`)] : ['None.']), '',
    '## Production invariants, read in the code', '',
    '| Invariant | Found | Where |', '|---|---|---|',
    ...inv.map((i) => `| ${i.name} | ${i.ok ? 'Yes' : 'No'} | \`${i.file}\` |`), '',
    '## Limits of this audit', '',
    ...criteria.audit_limits.map((l) => `- ${l}`),
    ...(report.langfuse?.length ? ['', '## Langfuse', '', ...report.langfuse.map((u) => `- ${u}`)] : []), '',
  ].join('\n');
}

export function audit(reports, criteria, root) {
  const first = reports[0];
  const report = { ...first, rows: reports.flatMap((r) => r.rows), langfuse: [...new Set(reports.flatMap((r) => r.langfuse ?? []))] };
  const m = measure(report.rows, criteria.limits);
  const judged = judge(m, criteria.limits, { free_model: report.free_model, langfuse_on: report.langfuse_on !== false });
  const inv = invariants(criteria.invariants, root);
  if (judged.verdict === 'Go' && inv.some((i) => !i.ok)) judged.verdict = 'Fix';
  return { verdict: judged.verdict, m, judged, inv, markdown: toMarkdown({ report, m, judged, inv, criteria }) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const o = args.indexOf('--out');
  const out = o >= 0 ? args.splice(o, 2)[1] : null;
  if (!args.length) { console.error('usage: audit.mjs report.json [...] --out audit.md'); process.exit(2); }
  const reports = args.map((f) => JSON.parse(readFileSync(f, 'utf8')).audit).filter(Boolean);
  if (!reports.length) { console.error('No audit block in these reports.'); process.exit(2); }
  const r = audit(reports, JSON.parse(readFileSync(join(here, 'criteria.json'), 'utf8')), join(here, '..'));
  if (out) writeFileSync(out, r.markdown);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, r.markdown);
  console.log(r.markdown);
  process.exit(r.verdict === 'Stop' ? 1 : 0);
}
