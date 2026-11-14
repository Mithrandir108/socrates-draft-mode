// Run with: node --test tests/*.test.js
// Case seen on the test deploy: the 1st code of ACCESS_CODES was refused, the others accepted.
// A copy-paste had hidden characters at the start of the value (BOM, zero-width space, quote...).
const test = require("node:test");
const assert = require("node:assert");
const { checkAccess, parseCodes } = require("../netlify/lib/access");

const ask = (code) => checkAccess({ headers: { "x-access-code": code } });

test("first code is accepted despite hidden characters, odd separators and spaces", () => {
  process.env.ACCESS_CODES =
    '﻿"​ florian : Eastward \r\n; maxime:Maxime.Pruvost,\tbora : Bora.Shehu ;;\nromain:Romain.Lapeyre"\n';
  delete process.env.ACCESS_CODE;

  assert.deepStrictEqual(parseCodes(process.env.ACCESS_CODES), [
    { name: "florian", code: "Eastward" },
    { name: "maxime", code: "Maxime.Pruvost" },
    { name: "bora", code: "Bora.Shehu" },
    { name: "romain", code: "Romain.Lapeyre" },
  ]);
  assert.deepStrictEqual(ask("Eastward"), { ok: true, visitor: "florian" });
  assert.deepStrictEqual(ask(" Eastward​"), { ok: true, visitor: "florian" }); // typed code is cleaned too
  assert.deepStrictEqual(ask("Romain.Lapeyre"), { ok: true, visitor: "romain" });
  assert.strictEqual(ask("eastward").ok, false); // codes stay case-sensitive
  assert.strictEqual(ask("").ok, false);
});

test("exact symptom: first code glued to ';' or to an invisible character", () => {
  delete process.env.ACCESS_CODE;
  for (const raw of ["florian:Eastward;maxime:Maxime.Pruvost", "florian:Eastward\u200B,maxime:Maxime.Pruvost"]) {
    process.env.ACCESS_CODES = raw;
    assert.deepStrictEqual(ask("Eastward"), { ok: true, visitor: "florian" }, JSON.stringify(raw));
    assert.deepStrictEqual(ask("Maxime.Pruvost"), { ok: true, visitor: "maxime" });
  }
});

test("ACCESS_CODE alone still works", () => {
  delete process.env.ACCESS_CODES;
  process.env.ACCESS_CODE = " trailbound\n";
  assert.deepStrictEqual(ask("trailbound"), { ok: true, visitor: "guest" });
  assert.strictEqual(ask("Eastward").ok, false);
});

test("control route lists names and counts, never codes", async () => {
  const { handler } = require("../netlify/functions/access");
  process.env.ACCESS_CODES = "florian:Eastward;maxime:Maxime.Pruvost";
  process.env.ACCESS_CODE = "trailbound";
  delete process.env.ANTHROPIC_API_KEY;
  const r = await handler({ httpMethod: "GET", queryStringParameters: { check: "1" } });
  assert.deepStrictEqual(JSON.parse(r.body), { count: 3, names: ["florian", "maxime", "guest (ACCESS_CODE)"], hasKey: false });
  for (const secret of ["Eastward", "Maxime.Pruvost", "trailbound"]) assert.ok(!r.body.includes(secret));
  assert.strictEqual((await handler({ httpMethod: "GET", queryStringParameters: {} })).statusCode, 404);
});
