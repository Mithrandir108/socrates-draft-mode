// The demo page. Replies, orders and policies come from data/, so this page and the app never disagree.
// data/scenarios.json only adds the steps shown under "Under the hood".
(async () => {
  const $ = (id) => document.getElementById(id);
  const TOPICS = { wismo: "Where’s my order?", returns: "Returns & exchanges", product: "Product questions", discount: "Discount codes", cancel: "Cancel an order" };
  const PREPARED = { phase: "Understand", title: "Message prepared", tag: "Code", text: "Emails and phone numbers are masked. The customer’s text goes to Claude as data only." };
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
  const load = (f) => fetch(`data/${f}.json`).then((r) => { if (!r.ok) throw new Error(`${f} ${r.status}`); return r.json(); });

  let scenarios, tickets, store;
  try { [scenarios, tickets, store] = await Promise.all(["scenarios", "tickets", "store"].map(load)); }
  catch (e) {
    console.error(e);
    $("sub").textContent = "The sample inbox did not load. Reload the page to try again.";
    return;
  }

  let i = 0, stage = "draft", edited = false;
  const ticket = () => tickets.find((t) => t.id === scenarios[i].ticket);

  // What the tool returned, read from the store's own order record.
  function lookup(s, t) {
    if (!s.lookup) return s.code || "";
    const o = store.orders[t.orderId];
    const facts = [o.status, o.carrier, o.eta && `expected ${o.eta}`, o.deliveredOn, o.total, o.codeUsed === "none" && "no code used"].filter(Boolean);
    return `${s.lookup} → ${t.orderId}\n${facts.join(" · ")}${s.policy ? `\nlookup_policy → ${s.policy}` : ""}`;
  }

  function view() {
    const c = scenarios[i], t = ticket(), own = c.tone === "stop";
    const steps = [PREPARED, ...c.steps.map((s) => ({ ...s, code: lookup(s, t) }))];
    if (stage === "rule") {
      steps.push({ phase: "Learn", title: "Correction turned into a rule", tag: "Waiting for Sophia", tone: "wait", text: "Claude compares both versions and writes 1 plain rule. It applies only if the owner keeps it.", code: t.demoRule });
      return { steps, tone: "wait", meta: "New rule, to confirm", say: t.demoRule, yes: ["Keep this rule", () => to("kept")], no: ["Not a rule", () => to("done")] };
    }
    const next = [i < scenarios.length - 1 ? "Next scenario" : "Back to the first", () => pick((i + 1) % scenarios.length)];
    if (stage === "kept") {
      steps.push({ phase: "Learn", title: "Rule kept", tag: "Active", tone: "ok", text: "Added to the rules the agent reads before every draft. The owner can remove it at any time.", code: t.demoRule });
      return { steps, tone: "ok", meta: "Learned", say: "The next late order gets the apology and the free shipping.", yes: next };
    }
    if (stage === "done") {
      steps.push({ phase: "Human decision", title: own ? "Owner takes over" : "Reply queued", tag: "Done", tone: "ok", text: own ? "The message leaves the agent’s list." : "send_reply only fills the owner’s queue. Nothing reaches the customer in this demo." });
      return { steps, tone: own ? "wait" : "ok", meta: own ? "With the owner" : "Approved", say: c.done, yes: next };
    }
    const first = { steps, tone: c.tone, meta: c.meta, say: c.text };
    return c.added
      ? { ...first, yes: ["Save Sophia’s version", () => { edited = true; to("rule"); }], no: ["Looks good as is", () => to("done")] }
      : { ...first, yes: [c.act, () => to("done")] };
  }

  function stepNode(s, n, delay) {
    const li = el("li", `step ${s.tone === "stop" || s.tone === "ok" ? s.tone : ""}`);
    if (delay !== null) { li.classList.add("in"); li.style.animationDelay = `${delay}ms`; }
    const head = el("header"), names = el("div"), num = el("span", "num", String(n));
    num.setAttribute("aria-hidden", "true");
    names.append(el("div", "phase", s.phase), el("h3", "", s.title));
    head.append(num, names, el("span", `tag ${s.tone || ""}`, s.tag));
    li.append(head, el("p", "", s.text));
    if (s.code) li.append(el("div", "code", s.code));
    return li;
  }

  // play: "none" at load, "all" for a new scenario or Replay, "last" after a click on the left.
  function render(play) {
    const c = scenarios[i], t = ticket(), v = view();
    document.querySelectorAll(".start .btn").forEach((b, k) => b.setAttribute("aria-pressed", String(k === i)));
    document.querySelectorAll(".bub, .box").forEach((n) => { n.hidden = false; });
    $("sub").textContent = `${TOPICS[t.topic]} · order ${t.orderId}`;
    $("from").textContent = `${t.customer} wrote`;
    $("body").replaceChildren(el(t.trap ? "mark" : "span", "", t.body));
    $("by").textContent = edited ? "Sophia’s version" : c.by || "Agent’s draft";
    $("reply").textContent = t.demoDraft.replace(/\nSophia$/, "");
    $("added").textContent = c.added || ""; $("added").hidden = !edited;
    $("box").className = `box ${v.tone}`;
    $("meta").textContent = v.meta; $("say").textContent = v.say;
    $("yes").textContent = v.yes[0]; $("yes").onclick = v.yes[1];
    $("no").hidden = !v.no;
    if (v.no) { $("no").textContent = v.no[0]; $("no").onclick = v.no[1]; }
    if (document.activeElement === $("no") && !v.no) $("yes").focus();
    const last = v.steps.length - 1;
    guide(v);
    $("steps").replaceChildren(...v.steps.map((s, k) => stepNode(s, k + 1, play === "all" ? k * 260 : play === "last" && k === last ? 0 : null)));
  }
  // Guided tour: 1 step per scenario; the next button to click carries the "Next" pill.
  const pill = el("span", "tour-pill", "Next"); pill.setAttribute("aria-hidden", "true"); pill.hidden = true; document.body.append(pill);
  let target = null, tourDone = false;
  // After a visitor's click, bring the next flagged control into view so they never have to scroll for it.
  let live = false; const wake = () => { live = true; };
  document.addEventListener("pointerdown", wake, { once: true }); document.addEventListener("keydown", wake, { once: true });
  function flag(b) { if (target) target.classList.remove("tour-target"); target = b; if (b) b.classList.add("tour-target"); if (b && live) reveal(b); }
  // At the end of the tour, bring the tour bar and the result under it back into view.
  function showResult() { if (!live) return; requestAnimationFrame(() => { const t = document.getElementById("tour"); if (!t) return; const top = t.getBoundingClientRect().top; if (top < 0 || top > innerHeight * 0.35) scrollTo({ top: top + scrollY - 16, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); }); }
  function reveal(b) { requestAnimationFrame(() => { if (target !== b || !b.offsetParent) return; const r = b.getBoundingClientRect(); if (r.top < 150 || r.bottom > innerHeight - 24) b.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); }); }
  function place() {
    if (!target || !target.offsetParent) { pill.hidden = true; placeTip(target, false); return; }
    const r = target.getBoundingClientRect(); pill.hidden = false; placeTip(target, true);
    const x = Math.min(r.right + scrollX - pill.offsetWidth - 10, document.documentElement.clientWidth + scrollX - pill.offsetWidth - 6);
    pill.style.left = `${Math.max(6, x)}px`; pill.style.top = `${r.top + scrollY - pill.offsetHeight / 2 - 2}px`;
  }
  // Tip bubble above the flagged control: what the step does and why, then the call to click (Florian 2026-12-20)
  const tip = document.createElement('div'); tip.className = 'tour-tip'; tip.hidden = true; tip.setAttribute('role', 'note');
  const tipTxt = document.createElement('p'); tip.append(tipTxt);
  const tipX = document.createElement('button'); tipX.type = 'button'; tipX.className = 'tour-tip-x'; tipX.setAttribute('aria-label', 'Close the tip'); tipX.textContent = '×';
  tip.append(tipX); document.body.append(tip);
  const tipM = document.createElement('p'); tipM.className = 'tour-tip-m'; tipM.hidden = true; $("tour").append(tipM);
  let tipOff = false;
  tipX.addEventListener('click', () => { tipOff = true; });
  function setTip(text) {
    tipOff = false; tipTxt.textContent = ''; tipM.textContent = text ? `${text} Click the flashing button.` : '';
    if (text) { const b = document.createElement('b'); b.textContent = 'Click the flashing button.'; tipTxt.append(`${text} `, b); }
  }
  function placeTip(t, visible) {
    const has = !!tipTxt.textContent, narrow = matchMedia('(max-width: 760px)').matches;
    tipM.hidden = !(has && narrow && !tipOff && t);
    tip.hidden = !visible || !has || narrow || tipOff;
    if (tip.hidden) return;
    const r = t.getBoundingClientRect(), tw = tip.offsetWidth, th = tip.offsetHeight, vw = document.documentElement.clientWidth;
    const cx = r.left + r.width / 2, tx = Math.min(Math.max(8, cx - tw / 2), vw - tw - 8), above = r.top - th - 22 > 70;
    tip.classList.toggle('below', !above);
    tip.style.left = `${tx + scrollX}px`; tip.style.top = `${above ? r.top + scrollY - th - 22 : r.bottom + scrollY + 14}px`;
    tip.style.setProperty('--ax', `${Math.min(Math.max(16, cx - tx), tw - 16)}px`);
  }
  const TIPS = {"rule:draft": "Claude drafted a reply to a late order. The owner adds a gesture, and that edit can teach the agent.", "rule:rule": "Claude turned the edit into 1 plain rule. It applies only if the owner keeps it.", "rule:kept": "The rule now shapes every late-order reply. Next, a message that tries to trick the agent.", "injection:draft": "This message tries to give the agent orders. Code flags it and the owner takes over, with nothing promised.", "injection:done": "The owner has the message, and no refund was promised. Next, what happens when Claude is down.", "outage:draft": "Claude is unreachable, so a backup reply goes to review. The inbox keeps working.", "outage:done": "The reply waits in the owner's queue, marked as a backup. Next, a customer asks for a forgotten discount.", "discount:draft": "Discounts are always the owner's call. The agent promises no money."};
  (function loop() { place(); requestAnimationFrame(loop); })();
  function guide(v) {
    const line = $("tourLine"), n = scenarios.length, end = i === n - 1 && (stage === "done" || stage === "kept");
    if (end) tourDone = true;
    if (tourDone && end) {
      line.textContent = "Tour done. Pick any scenario, or replay the tour."; $("tourReplay").hidden = false; setTip(""); flag(null); showResult(); return;
    }
    $("tourReplay").hidden = true;
    line.replaceChildren(el("b", "", `Step ${i + 1} of ${n}`), el("i", "", "·"), document.createTextNode(v.yes[0]));
    setTip(TIPS[`${scenarios[i].id}:${stage}`] || "");
    flag($("yes"));
  }
  function to(s) { stage = s; if ($("no") === document.activeElement) $("yes").focus(); render("last"); }
  function pick(k) { i = k; stage = "draft"; edited = false; render("all"); }

  scenarios.forEach((c, k) => {
    const b = el("button", "btn", `${k + 1} · ${c.label}`);
    b.type = "button"; b.onclick = () => pick(k);
    document.querySelector(".start").append(b);
  });
  $("replay").onclick = () => pick(i);
  $("tourReplay").onclick = () => { tourDone = false; pick(0); $("yes").focus({ preventScroll: true }); $("tour").scrollIntoView({ block: "start", behavior: "smooth" }); };
  $("fold").onclick = () => {
    const shut = $("hood").classList.toggle("folded");
    $("fold").textContent = shut ? "Show steps" : "Hide steps";
    $("fold").setAttribute("aria-expanded", String(!shut));
  };
  if (matchMedia("(max-width: 760px)").matches) $("fold").click();
  render("none");
})();
