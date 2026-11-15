// Reads the owner's FAQ page from its link: text only, 20 Q&A at most, always as data, never as instructions.
// POST { url } → 200 { items: [{ q, a }], found } or 422 { error: "unreadable", reason }.
// The page is only read here; the Q&A it holds then travel like pasted ones (cleaned again in draft.js).
//
// Safety, because the link comes from a visitor:
// - http or https only, no login in the link, usual ports only;
// - the address must be a public one (no localhost, no private or internal network), checked again
//   at every redirect (3 at most);
// - 6 s and 1 MB at most; only web pages or plain text.
const dns = require("dns").promises;
const net = require("net");
const { checkAccess } = require("../lib/access");
const { faqFromHtml } = require("../lib/faq");

const TIME_MS = 6000;
const MAX_BYTES = 1024 * 1024;
const MAX_REDIRECTS = 3;

const json = (statusCode, body) => ({ statusCode, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const unreadable = (reason) => {
  console.warn(`[faqlink] unreadable: ${reason}`);
  return json(422, { error: "unreadable", reason });
};

// Private, local, internal or reserved addresses are refused.
function isPublicIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return !(a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224);
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v.startsWith("::ffff:")) return isPublicIp(v.slice(7));
    return !(v === "::" || v === "::1" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe8") || v.startsWith("fe9") ||
      v.startsWith("fea") || v.startsWith("feb") || v.startsWith("ff"));
  }
  return false;
}

let lookup = (host) => dns.lookup(host, { all: true });

async function checkUrl(raw) {
  let u;
  try { u = new URL(String(raw || "").trim()); } catch { throw new Error("not a link"); }
  if (!["http:", "https:"].includes(u.protocol)) throw new Error("not http or https");
  if (u.username || u.password) throw new Error("login in link");
  if (u.port && !["80", "443"].includes(u.port)) throw new Error("unusual port");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (/^localhost$|\.local$|\.internal$/i.test(host)) throw new Error("local address");
  const addrs = net.isIP(host) ? [{ address: host }] : await lookup(host);
  if (!addrs.length || !addrs.every((a) => isPublicIp(a.address))) throw new Error("not a public address");
  return u;
}

// Reads the body up to MAX_BYTES, then stops.
async function readCapped(res) {
  if (!res.body || !res.body.getReader) return (await res.text()).slice(0, MAX_BYTES);
  const reader = res.body.getReader();
  const chunks = []; let size = 0;
  while (size < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); size += value.length;
  }
  reader.cancel().catch(() => {});
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8").slice(0, MAX_BYTES);
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return json(405, { error: "POST only" });
  const access = checkAccess(event);
  if (!access.ok) return json(401, { error: "wrong_code" });
  let input;
  try { input = JSON.parse(event.body || "{}"); } catch { return json(400, { error: "bad_request" }); }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIME_MS);
  try {
    let url = await checkUrl(input.url);
    let res;
    for (let hop = 0; ; hop++) {
      res = await fetch(url, { redirect: "manual", signal: ctrl.signal, headers: { "user-agent": "DraftModeFAQReader/1.0", accept: "text/html,text/plain" } });
      if (res.status < 300 || res.status >= 400) break;
      if (hop >= MAX_REDIRECTS) return unreadable("too many redirects");
      url = await checkUrl(new URL(res.headers.get("location") || "", url).toString());
    }
    if (!res.ok) return unreadable(`page answered ${res.status}`);
    const type = (res.headers.get("content-type") || "").toLowerCase();
    if (type && !/text\/html|text\/plain|application\/xhtml/.test(type)) return unreadable(`not a web page (${type})`);
    const items = faqFromHtml(await readCapped(res)).map(({ q, a }) => ({ q, a }));
    if (!items.length) return unreadable("no question and answer found");
    return json(200, { items, found: items.length });
  } catch (e) {
    return unreadable(e.name === "AbortError" ? "too slow" : e.message);
  } finally {
    clearTimeout(timer);
  }
};

// For tests.
exports._setLookup = (fn) => { lookup = fn; };
exports.isPublicIp = isPublicIp;
