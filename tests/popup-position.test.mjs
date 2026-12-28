// The month picker opens next to its pill and inside the view, wherever the pill is (conv-696),
// and still closes the way it did. Real app.html in headless Chrome. Run: node tests/popup-position.test.mjs
import assert from "node:assert";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const chrome = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p) => p && existsSync(p));
assert.ok(chrome, "Chrome not found: set CHROME_PATH");

// Runs in the outer page: one app per width, driven like a user would.
const probe = async () => {
  const out = {};
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    for (const width of [320, 390, 1280]) {
      const f = document.createElement("iframe");
      f.style.cssText = `width:${width}px;height:700px;border:0`;
      f.src = "/app.html?demo=1";
      document.body.append(f);
      for (let i = 0; !f.contentWindow.__onespendsBooted; i++) { if (i > 200) throw new Error(`the app did not boot at ${width}px`); await sleep(50); }
      const w = f.contentWindow, d = w.document, $ = (id) => d.getElementById(id);
      const pill = $("monthButton"), panel = $("monthPickerPanel");
      const box = (el) => { const { left, top, right, bottom } = el.getBoundingClientRect(); return { left, top, right, bottom }; };
      const shot = async () => { await sleep(150); return { hidden: panel.hidden, pill: box(pill), panel: box(panel), w: d.documentElement.clientWidth, h: w.innerHeight, scroll: d.documentElement.scrollWidth }; };
      const r = out[width] = {};
      pill.click(); r.header = await shot();
      d.body.click(); r.outside = panel.hidden;
      pill.click(); await sleep(50);
      d.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      r.escape = panel.hidden && d.activeElement === pill && pill.getAttribute("aria-expanded") === "false";
      const nav = pill.parentElement;
      d.body.append(nav); // out of the header, so the pill can stand anywhere
      nav.style.cssText = "position:fixed;left:0;bottom:0;margin:0;width:120px";
      pill.click(); r.bottomLeft = await shot();
      nav.style.cssText = "position:fixed;right:0;top:0;margin:0;width:120px"; // moved while open
      w.dispatchEvent(new w.Event("resize"));
      r.topRight = await shot();
      f.remove();
    }
  } catch (e) { out.error = String(e.stack || e); }
  await fetch("/result", { method: "POST", body: JSON.stringify(out) });
};

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };
let done;
const result = new Promise((res) => { done = res; });
const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://x").pathname;
  if (path === "/result") { let s = ""; for await (const c of req) s += c; res.end(); return done(JSON.parse(s)); }
  if (path === "/probe") { res.setHeader("content-type", "text/html"); return res.end(`<!DOCTYPE html><meta charset="utf-8"><body><script>(${probe})()</script>`); }
  const file = join(ROOT, path);
  if (!existsSync(file) || !TYPES[extname(file)]) { res.statusCode = 404; return res.end(); }
  res.setHeader("content-type", TYPES[extname(file)]);
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));

const dir = mkdtempSync(join(tmpdir(), "onespends-popup-"));
const browser = spawn(chrome, ["--headless=new", "--no-sandbox", "--disable-gpu", "--no-first-run", "--window-size=1400,900", "--remote-debugging-port=0", `--user-data-dir=${dir}`, `http://127.0.0.1:${server.address().port}/probe`], { stdio: "ignore" });
const exited = new Promise((r) => browser.on("exit", r));
let timer, got;
try {
  got = await Promise.race([result, new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("no result from Chrome in 60 s")), 60000); })]);
} finally {
  clearTimeout(timer); browser.kill(); await exited;
  server.closeAllConnections(); server.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
assert.ok(!got.error, got.error);

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`ok - ${name}`); }
  catch (e) { console.error(`FAIL - ${name}\n  ${e.message}`); process.exitCode = 1; }
}
const placed = ({ hidden, pill, panel, w, h, scroll }, side) => {
  assert.ok(!hidden, "it did not open");
  assert.ok(panel.left >= 0 && panel.top >= 0 && panel.right <= w && panel.bottom <= h, `outside the ${w}x${h} view: ${JSON.stringify(panel)}`);
  const gap = side === "below" ? panel.top - pill.bottom : pill.top - panel.bottom;
  assert.ok(Math.abs(gap - 8) <= 1, `${gap}px ${side} the pill, not 8px`);
  assert.ok(panel.left < pill.right && panel.right > pill.left, "not over or under the pill");
  assert.ok(scroll <= w, `the page scrolls sideways (${scroll}px)`);
};
for (const [width, r] of Object.entries(got)) {
  test(`${width}px: opens under the pill in the header`, () => placed(r.header, "below"));
  test(`${width}px: flips above a pill at the bottom left`, () => placed(r.bottomLeft, "above"));
  test(`${width}px: follows the pill when it moves while open`, () => placed(r.topRight, "below"));
  test(`${width}px: an outside click closes it`, () => assert.ok(r.outside));
  test(`${width}px: Escape closes it and gives the pill focus`, () => assert.ok(r.escape));
}
console.log(`${passed} passed`);
