// A scanned receipt in the real app.html: what the confirm form shows and what is saved. The OCR engine is replaced
// by a stub that returns the text of the chosen file. Run: node tests/scan-form.test.mjs
import { inChrome, summary } from "./helpers.mjs";

const ocr = `export const ocrImage = (file) => file.text(), getQuality = () => "best", getEngine = () => "tesseract",
  isPpocrReady = () => false, getOcrInfo = () => ({});`;

await inChrome(async (it) => {
  /* global eq, until, sleep */
  localStorage.setItem("onespends_tour_seen", "1");
  const f = document.createElement("iframe");
  f.style.cssText = "width:320px;height:800px;border:0";
  document.body.append(f);
  f.src = "/app.html";
  await until(() => f.contentWindow.__onespendsBooted, "the app to boot");
  const w = f.contentWindow, d = w.document;
  const $ = (id) => d.getElementById(id);
  const stored = async () => (await w.eval("import('/js/db.js')")).getAllSpends();
  const scan = async (...lines) => {
    if ($("spendDialog").open) $("spendDialog").close();
    const list = new w.DataTransfer();
    list.items.add(new w.File([lines.join("\n")], "receipt.jpg"));
    $("receiptFile").files = list.files;
    $("receiptFile").dispatchEvent(new w.Event("change"));
    await until(() => $("spendDialog").open, "the confirm form");
  };
  const form = () => ["vendor", "amount", "currency", "date", "category"].map((id) => $(id).value);
  const save = async () => { $("submitBtn").click(); await until(() => !$("spendDialog").open, "the save"); };

  await it("an even exchange of $0 is filled in from the receipt and saved", async () => {
    await scan("VISI0NS ELEC", "CALGARY, AB T2K 6K1", "05/10/2026 14:32", "RETURN -268.00", "ITEM 268.00", "AMOUNT: $0.00", "www.visions.ca");
    eq([form(), $("currencyHint").hidden], [["Visions", "0", "CAD", "2026-05-10", "未分類"], true]);
    await save();
    eq((await stored()).map((r) => [r.vendor, r.amount, r.currency, r.date, r.category]), [["Visions", 0, "CAD", "2026-05-10", "未分類"]]);
  });
  await it("an unknown currency is left for the user, and nothing is saved until it is picked", async () => {
    await scan("MYSTERY SHOP", "24/10/2026", "TOTAL 42.00");
    eq([$("currency").value, $("currencyHint").hidden, $("currency").checkValidity()], ["", false, false]);
    eq(d.documentElement.scrollWidth <= 320, true, "no sideways scroll at 320 px");
    $("submitBtn").click();
    await sleep(150);
    eq([$("spendDialog").open, (await stored()).length], [true, 1]);
    $("currency").value = "GBP";
    $("currency").dispatchEvent(new w.Event("change"));
    eq($("currencyHint").hidden, true);
    await save();
    eq((await stored()).map((r) => r.currency).sort(), ["CAD", "GBP"]);
  });
  await it("the next manual entry starts at HKD again, without the hint", async () => {
    await scan("MYSTERY SHOP", "TOTAL 42.00");
    $("spendDialog").close();
    $("addBtn").click();
    eq([$("currency").value, $("currencyHint").hidden], ["HKD", true]);
  });
}, (req) => (req.url.startsWith("/js/ocr.js") ? new Response(ocr, { headers: { "content-type": "text/javascript" } }) : null));
summary();
