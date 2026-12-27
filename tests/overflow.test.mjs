// No card widens the 320px view, with the longest title and the biggest price in it (conv-684).
// Real layout in headless Chrome (preinstalled on GitHub's ubuntu runners). Run: node tests/overflow.test.mjs
import assert from "node:assert";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const read = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8");
const TITLE = "Internationalization Workstation Professional Anniversary Edition 超長標題測試內容不可撐闊卡片亦不可推闊畫面";
const PRICE = "HK$1,234,567,890.00";
const chrome = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p) => p && existsSync(p));
assert.ok(chrome, "Chrome not found: set CHROME_PATH");

const lists = read("value.html").match(/<ul class="value-list"[\s\S]*?<\/ul>/g);
assert.ok(lists && lists.length, "value.html has its price lists");
const card = (cls, ccy, count) => `<article class="glance-card${cls}"><div class="gc-top"><span class="gc-ccy">${ccy}</span><span class="gc-count">${count}</span></div>
  <div class="gc-amt">1,234,567,890<small>.00</small></div><div class="gc-foot"><span class="gc-delta up">▲ 100%</span><span class="gc-vs">vs 上月</span></div></article>`;
const cards = (ccy, count) => `<div class="glance-cards">${card(" primary", ccy, count)}${card("", ccy, count)}${card("", ccy, count)}</div>`;
const stress = (html) => html.replace(/(class="v-name">)[^<]*/g, `$1${TITLE}`).replace(/(class="v-price">)[^<]*/g, `$1${PRICE}`);
const doc = (body) => `<!DOCTYPE html><meta name="viewport" content="width=device-width"><style>${read("styles.css")}\n${read("app.css")}</style><main class="wrap">${body}</main>`;
const CASES = {
  served: doc(lists.join("") + cards("HKD", "12 筆")),
  "longest title, biggest price": doc(stress(lists.join("")) + cards(TITLE, "12 筆")),
  "biggest price as the title": doc(stress(lists.join("")) + cards(PRICE, PRICE)),
};

// Runs in the outer page: every box and every run of text against the 320px frame.
const probe = () => {
  const out = {};
  for (const f of document.querySelectorAll("iframe")) {
    const d = f.contentDocument, bad = new Set(), r = d.createRange();
    for (const el of d.querySelectorAll("li, li *, article, article *")) {
      if (el.closest(".gc-amt")) continue; // cut with an ellipsis by design
      r.selectNodeContents(el);
      const right = Math.max(el.getBoundingClientRect().right, r.getBoundingClientRect().right);
      const box = el.closest("li, article").getBoundingClientRect();
      if (!el.querySelector(".gc-amt") && right > Math.min(320, box.right) + 1) bad.add(`${el.className || el.tagName} ends at ${Math.round(right)}px`);
    }
    out[f.title] = {
      width: d.documentElement.clientWidth, scroll: d.documentElement.scrollWidth, boxes: d.querySelectorAll("li, article").length, bad: [...bad],
      wrapped: [...d.querySelectorAll(".v-price, .gc-ccy, .gc-count")].filter((e) => { r.selectNodeContents(e); return r.getBoundingClientRect().height > 30; }).map((e) => e.textContent),
    };
  }
  document.body.innerHTML = `<pre id="out">${btoa(unescape(encodeURIComponent(JSON.stringify(out))))}</pre>`;
};
const attr = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
const dir = mkdtempSync(join(tmpdir(), "onespends-overflow-"));
let got;
try {
  const page = join(dir, "page.html");
  writeFileSync(page, `<!DOCTYPE html><meta charset="utf-8"><body>${Object.entries(CASES).map(([k, h]) => `<iframe title="${k}" style="width:320px;height:640px;border:0" srcdoc="${attr(h)}"></iframe>`).join("")}<script>addEventListener("load", ${probe})</script>`);
  const dom = execFileSync(chrome, ["--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars", "--no-first-run", `--user-data-dir=${join(dir, "profile")}`, "--dump-dom", pathToFileURL(page).href], { encoding: "utf8", timeout: 60000, stdio: ["ignore", "pipe", "ignore"] });
  got = JSON.parse(Buffer.from(dom.match(/<pre id="out">([^<]+)/)[1], "base64").toString("utf8"));
} finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`ok - ${name}`); }
  catch (e) { console.error(`FAIL - ${name}\n  ${e.message}`); process.exitCode = 1; }
}
for (const [name, r] of Object.entries(got)) test(`320px, ${name}: nothing leaves its card or the view`, () => {
  assert.strictEqual(r.width, 320);
  assert.ok(r.boxes > 10, "the cards were laid out");
  assert.deepStrictEqual(r.bad, []);
  assert.ok(r.scroll <= 320, `the page scrolls sideways (${r.scroll}px)`);
});
test("320px: the real prices and currency codes stay on one line", () => assert.deepStrictEqual(got.served.wrapped, []));
console.log(`${passed} passed`);
