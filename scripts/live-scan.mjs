// Scans generated receipt images on the live site with the real OCR engine and checks the confirm form.
// Run after a deploy that touches scanning: node scripts/live-scan.mjs [site URL]
// It uses an empty throwaway Chrome profile, so no real records are read or changed.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const site = (process.argv[2] || "https://onespends.dawnstudio.app").replace(/\/$/, "");
const CASES = [
  { name: "an even exchange with a garbled logo", save: true,
    lines: ["VI5IQNS ELECTRQNICS", "CALGARY, AB T2K 6K1", "05/10/2026 14:32", "ITEM RETURN    -268.00", "ITEM            268.00", "AMOUNT:          $0.00", "WWW.VISIONS.CA"],
    want: ["Visions", "0", "CAD", "2026-05-10", "未分類"] },
  { name: "a readable name above the till supplier's address",
    lines: ["GREEN LANE PHARMACY SDN BHD", "24 October, 2026", "TOTAL         RM 31.80", "POWERED BY WWW.SISPOS.COM.MY"],
    want: ["GREEN LANE PHARMACY SDN BHD", "31.8", "MYR", "2026-10-24", "未分類"] },
  { name: "a receipt that does not show its currency",
    lines: ["MYSTERY SHOP", "24 October, 2026", "TOTAL            42.00"],
    want: ["MYSTERY SHOP", "42", "", "2026-10-24", "未分類"] },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, what, seconds) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(300)) {
    const v = await Promise.resolve().then(fn).catch(() => null);
    if (v) return v;
  }
  throw new Error(`timed out: ${what}`);
}

// Runs in the page: draws the lines as an image and gives it to the scan input.
const giveReceipt = async (lines) => {
  const c = Object.assign(document.createElement("canvas"), { width: 900, height: lines.length * 70 + 80 });
  const g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = "#000"; g.font = "38px Courier New";
  lines.forEach((l, i) => g.fillText(l, 40, 80 + i * 70));
  const files = new DataTransfer();
  files.items.add(new File([await new Promise((r) => c.toBlob(r, "image/png"))], "receipt.png", { type: "image/png" }));
  const input = document.getElementById("receiptFile");
  input.files = files.files;
  input.dispatchEvent(new Event("change"));
};

const chrome = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find((p) => p && existsSync(p));
assert.ok(chrome, "Chrome not found: set CHROME_PATH");
const profile = mkdtempSync(join(tmpdir(), "onespends-live-"));
const browser = spawn(chrome, ["--headless=new", "--window-size=390,844", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
const closed = new Promise((r) => browser.on("exit", r));
try {
  const port = await waitFor(() => readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0], "Chrome to start", 20);
  const tab = await waitFor(async () => (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page"), "a tab", 10);
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  const waiting = new Map(); let id = 0;
  ws.onmessage = (e) => { const m = JSON.parse(e.data); waiting.get(m.id)?.(m); };
  const send = (method, params) => new Promise((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expression) => {
    const { result } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const booted = () => waitFor(() => run("window.__onespendsBooted"), "the app to start", 30);
  await send("Page.navigate", { url: `${site}/app.html` });
  await booted();
  await run(`localStorage.setItem("onespends_tour_seen", "1")`); // the tour covers the screen on a first visit
  await send("Page.reload", {});
  await sleep(1000);
  await booted();
  for (const { name, lines, want, save } of CASES) {
    await run(`(${giveReceipt})(${JSON.stringify(lines)})`);
    await waitFor(() => run(`document.getElementById("spendDialog").open`), "the confirm form", 120);
    const got = await run(`["vendor","amount","currency","date","category"].map((i) => document.getElementById(i).value)`);
    assert.deepEqual(got, want, name);
    assert.equal(await run(`document.getElementById("currencyHint").hidden`), want[2] !== "", "the currency hint");
    if (save) {
      await run(`document.getElementById("submitBtn").click()`);
      const row = await waitFor(() => run(`document.querySelector("#recentList .spend-row")?.textContent.replace(/\\s+/g, " ").trim()`), "the saved row", 10);
      console.log(`ok - ${name}: saved "${row}"`);
    } else {
      await run(`document.getElementById("spendDialog").close()`);
      console.log(`ok - ${name}: ${JSON.stringify(got)}`);
    }
  }
} finally {
  browser.kill(); await closed;
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
