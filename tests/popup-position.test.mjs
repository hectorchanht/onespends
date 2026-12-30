// The month picker opens next to its pill and inside the view, wherever the pill is (conv-696),
// and still closes the way it did. Real app.html in headless Chrome. Run: node tests/popup-position.test.mjs
import assert from "node:assert";
import { chromeResult, summary, test } from "./helpers.mjs";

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

const got = await chromeResult(`(${probe})()`);
assert.ok(!got.error, got.error);

const placed = ({ hidden, pill, panel, w, h, scroll }, side) => {
  assert.ok(!hidden, "it did not open");
  assert.ok(panel.left >= 0 && panel.top >= 0 && panel.right <= w && panel.bottom <= h, `outside the ${w}x${h} view: ${JSON.stringify(panel)}`);
  const gap = side === "below" ? panel.top - pill.bottom : pill.top - panel.bottom;
  assert.ok(Math.abs(gap - 8) <= 1, `${gap}px ${side} the pill, not 8px`);
  assert.ok(panel.left < pill.right && panel.right > pill.left, "not over or under the pill");
  assert.ok(scroll <= w, `the page scrolls sideways (${scroll}px)`);
};
for (const [width, r] of Object.entries(got)) {
  await test(`${width}px: opens under the pill in the header`, () => placed(r.header, "below"));
  await test(`${width}px: flips above a pill at the bottom left`, () => placed(r.bottomLeft, "above"));
  await test(`${width}px: follows the pill when it moves while open`, () => placed(r.topRight, "below"));
  await test(`${width}px: an outside click closes it`, () => assert.ok(r.outside));
  await test(`${width}px: Escape closes it and gives the pill focus`, () => assert.ok(r.escape));
}
summary();
