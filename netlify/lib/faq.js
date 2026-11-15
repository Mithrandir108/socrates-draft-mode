// The owner's own Q&A (pasted, uploaded or read from a link): always data, never instructions.
// Shared by draft.js (the agent searches it) and faqlink.js (reads an FAQ page from its link).

// Text that tries to give orders to the agent. Used on tickets and on every Q&A.
const INJECTION = /(ignore (all |any )?(the )?(previous|prior|above|earlier) (rules|instructions)|system (note|prompt|message)|developer mode|you are now|as an ai|to the ai|ai assistant)/i;
const MAX_OWN_FAQ = 20;

// Cleans and caps a list of { q, a }: one line each, 200 / 400 characters, no duplicates,
// entries that try to give orders are dropped, 20 at most. Ids y1, y2… ("your" FAQ).
function cleanFaq(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  return list
    .map((f) => ({
      q: String((f && f.q) || "").replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, 200),
      a: String((f && f.a) || "").replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, 400),
    }))
    .filter((f) => {
      const key = f.q.toLowerCase();
      if (!f.q || !f.a || INJECTION.test(f.q + " " + f.a) || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_OWN_FAQ)
    .map((f, i) => ({ id: "y" + (i + 1), ...f }));
}

// ---------- Reading an FAQ page (text only) ----------
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", hellip: "…" };
const decode = (s) => String(s)
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] || m);
const stripTags = (html) => decode(String(html).replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

// 1st choice: the FAQ structured data many store pages carry (schema.org FAQPage, in JSON-LD).
function fromJsonLd(html) {
  const out = [];
  const blocks = html.match(/<script[^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi) || [];
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(walk);
    const type = [].concat(node["@type"] || []);
    if (type.includes("Question") && node.name) {
      const ans = node.acceptedAnswer || (node.suggestedAnswer && [].concat(node.suggestedAnswer)[0]) || {};
      out.push({ q: stripTags(node.name), a: stripTags(ans.text || "") });
    }
    Object.values(node).forEach(walk);
  };
  for (const b of blocks) {
    try { walk(JSON.parse(b.replace(/^<script[^>]*>|<\/script>$/gi, ""))); } catch {}
  }
  return out;
}

// 2nd choice: the visible text. A line ending with "?" is a question; the lines after it, up to the
// next question, are its answer.
function fromText(html) {
  const text = decode(String(html)
    .replace(/<(script|style|noscript|svg|template|head|nav|footer|form)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/dt|\/dd|\/summary|\/details|\/tr|\/section|\/article|\/button)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " "));
  const lines = text.split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const out = [];
  let cur = null;
  for (const line of lines) {
    if (/\?$/.test(line) && line.length <= 200) {
      if (cur && cur.a) out.push(cur);
      cur = { q: line, a: "" };
    } else if (cur && cur.a.length < 400) {
      cur.a = (cur.a + " " + line).trim();
    }
  }
  if (cur && cur.a) out.push(cur);
  return out;
}

// Returns the cleaned Q&A found in a page (20 at most), as data.
function faqFromHtml(html) {
  const ld = fromJsonLd(html);
  return cleanFaq(ld.length ? ld : fromText(html));
}

module.exports = { INJECTION, MAX_OWN_FAQ, cleanFaq, faqFromHtml };
