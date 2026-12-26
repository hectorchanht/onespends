// One button source: every button takes its look from styles.css. Run: node tests/buttons.test.mjs
import assert from "node:assert";
import { readFileSync } from "node:fs";

const read = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8");
const css = read("styles.css"), app = read("app.css").replace(/\/\*[\s\S]*?\*\//g, "");
const PAGES = ["app.html", "index.html", "guides.html", "tour.html", "value.html"];
const PAINT = /(^|[;{\s])(background(-color|-image)?|border|box-shadow)\s*:/;
let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`ok - ${name}`); }
  catch (e) { console.error(`FAIL - ${name}\n  ${e.message}`); process.exitCode = 1; }
}
const buttons = [...PAGES, "js/app.js"].flatMap((f) =>
  [...read(f).replace(/^\s*\/\/.*$/gm, "").matchAll(/<button\b[^>]*>/g)].map((m) => ({ f, tag: m[0], cls: (m[0].match(/class="([^"]*)"/) || [, ""])[1].split(/\s+/).filter(Boolean) })));

test("no <button> is painted by an inline style", () => {
  assert.ok(buttons.length > 20, "the scan found the buttons");
  assert.deepStrictEqual(buttons.filter((b) => /\sstyle=/.test(b.tag)).map((b) => `${b.f} ${b.tag}`), []);
});
test("every <button> wears a shared class or a named component class", () => {
  const known = ["btn", "icon-btn", "link-btn", "month-pill", "range-chip", "spend-row", "legend-chip"];
  assert.deepStrictEqual(buttons.filter((b) => !b.cls.some((c) => known.includes(c))).map((b) => `${b.f} ${b.tag}`), []);
});
test("app.css does not paint .btn, .icon-btn or a private button class", () => {
  const bad = [...app.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, sel, body]) => /\.(btn|icon-btn|gc-btn|scan-fab)(?![\w-])(?!:|\[)[^,:]*$/m.test(sel.trim()) && PAINT.test(body))
    .map(([, sel]) => sel.trim());
  assert.deepStrictEqual(bad, []);
});
test("every variant a button wears is defined in styles.css", () => {
  for (const v of [".icon-btn", ".icon-btn.round", ".icon-btn.on-brand", ".icon-btn.fab", ".btn.on-alert"]) assert.ok(css.includes(v + " {"), v);
});
test("pages and the service worker ask for the same css/js versions", () => {
  const sw = read("sw.js");
  for (const f of PAGES) for (const [, url] of read(f).matchAll(/(?:href|src)="(\.\/[^"]+\?v=\d+)"/g)) assert.ok(sw.includes(`"${url}"`), `${f} loads ${url}, sw.js does not cache it`);
});
console.log(`${passed} passed`);
