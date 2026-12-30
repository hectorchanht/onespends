// The real app.html in headless Chrome: add, edit, delete, import, export. Run: node tests/app-flow.test.mjs
import { inChrome, summary } from "./helpers.mjs";

await inChrome(async (it) => {
  /* global eq, until, sleep */
  const f = document.createElement("iframe");
  f.style.cssText = "width:390px;height:800px;border:0";
  document.body.append(f);
  let w, d;
  const $ = (id) => d.getElementById(id);
  const open = async () => {
    f.src = "about:blank"; await sleep(50);
    f.src = "/app.html";
    await until(() => f.contentWindow.__onespendsBooted, "the app to boot");
    w = f.contentWindow; d = w.document;
    w.confirm = () => true;
  };
  const rows = () => [...d.querySelectorAll("#recentList .spend-row")];
  const vendors = () => rows().map((r) => r.querySelector(".sr-vendor").textContent);
  const stored = async () => (await w.eval("import('/js/db.js')")).getAllSpends();
  const today = () => { const t = new Date(); return new Date(t - t.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  // Clicks, then waits until the form is closed and the list is drawn again.
  const clickAndRender = async (id) => {
    const old = $("recentList").firstElementChild;
    $(id).click();
    await until(() => !$("spendDialog").open && !old.isConnected, "the list to be drawn again");
  };
  const save = async (fields) => {
    for (const [id, v] of Object.entries(fields)) $(id).value = v;
    await clickAndRender("submitBtn");
  };
  const importFile = async (name, text) => {
    const list = new w.DataTransfer();
    list.items.add(new w.File([text], name));
    $("status").textContent = "";
    $("csvFile").files = list.files;
    $("csvFile").dispatchEvent(new w.Event("change"));
    return until(() => $("status").textContent, "the import to end");
  };
  const exported = async () => {
    let blob;
    const real = w.URL.createObjectURL;
    w.URL.createObjectURL = (b) => { blob = b; return "#"; };
    $("exportBtn").click();
    w.URL.createObjectURL = real;
    return blob.text();
  };

  localStorage.setItem("onespends_tour_seen", "1"); // the first visit starts the tour, which covers the screen
  await open();
  await it("a saved spend is listed, counted and still there after a reload", async () => {
    $("addBtn").click();
    await save({ vendor: "大家樂", amount: "48.5", category: "餐飲" });
    eq(vendors(), ["大家樂"]);
    eq($("glanceCards").textContent.includes("48.50"), true, "the month total");
    await open();
    eq(vendors(), ["大家樂"]);
    const [r] = await stored();
    eq([r.amount, r.currency, r.date, r.category, r.source], [48.5, "HKD", today(), "餐飲", "manual"]);
  });
  await it("an incomplete form saves nothing", async () => {
    $("addBtn").click();
    $("vendor").value = "   "; $("amount").value = "5";
    $("submitBtn").click();
    await sleep(150);
    eq([$("spendDialog").open, (await stored()).length], [true, 1]);
    $("spendDialog").close();
  });
  await it("editing changes that record and adds none", async () => {
    rows()[0].click();
    eq([$("vendor").value, $("amount").value, $("category").value], ["大家樂", "48.5", "餐飲"]);
    await save({ amount: "50" });
    eq((await stored()).map((r) => [r.vendor, r.amount]), [["大家樂", 50]]);
  });
  await it("names and notes are shown as text, never run as HTML", async () => {
    const evil = `<img src=x onerror="window.hacked=1">`;
    $("addBtn").click();
    await save({ vendor: evil, amount: "1", note: evil });
    await sleep(200);
    eq([vendors().includes(evil), d.querySelectorAll("#recentList img, #statsSection img").length, w.hacked], [true, 0, undefined]);
  });
  await it("delete asks first, and only a yes deletes", async () => {
    const row = () => rows().find((r) => r.textContent.includes("onerror"));
    w.confirm = () => false;
    row().click(); $("deleteBtn").click(); await sleep(100);
    eq((await stored()).length, 2);
    w.confirm = () => true;
    await clickAndRender("deleteBtn");
    eq(vendors(), ["大家樂"]);
  });
  const csv = `date,vendor,amount,currency,category,note\n${today()},"Shop, ""A""",12.5,USD,購物,"two\nlines"\n${today()},B,7,,,\n`;
  const askedFor = async (name, text) => {
    const list = new w.DataTransfer();
    list.items.add(new w.File([text], name));
    $("status").textContent = "";
    $("csvImportButton").click();
    $("csvFile").files = list.files;
    $("csvFile").dispatchEvent(new w.Event("change"));
    await until(() => !$("importAsk").hidden || $("status").textContent, "the import to ask or end");
    return !$("importAsk").hidden;
  };
  await it("an import with no currency asks, and saves nothing until one is picked", async () => {
    for (const [name, text] of [
      ["a.csv", `date,vendor,amount\n${today()},Ask,9\n`],
      ["a.json", `[{"date":"${today()}","name":"Ask","amount":9}]`],
      ["a.html", `<table><tr><th>日付</th><th>商品名</th><th>金額</th></tr><tr><td>${today()}</td><td>Ask</td><td>9</td></tr></table>`],
    ]) {
      eq([await askedFor(name, text), $("importDialog").open, $("importCurrency").value], [true, true, ""], name);
      eq($("importDialog").scrollWidth <= $("importDialog").clientWidth, true, "no sideways scroll");
      $("importConfirm").click();
      await sleep(100);
      eq([$("importDialog").open, (await stored()).length], [true, 1], `${name}, nothing picked`);
      $("importDialog").close();
      await until(() => $("status").textContent, "the cancel to be reported");
      eq([(await stored()).length, $("importAsk").hidden, $("importCurrency").value], [1, true, "auto"], `${name}, cancelled`);
    }
  });
  await it("a currency picked before the file is used without asking", async () => {
    $("importCurrency").value = "SGD";
    eq(await askedFor("b.csv", `date,vendor,amount\n${today()},Before,3\n`), false);
    const r = (await stored()).find((x) => x.vendor === "Before");
    eq([r.currency, $("importDialog").open], ["SGD", false]);
    rows().find((x) => x.textContent.includes("Before")).click();
    await clickAndRender("deleteBtn");
  });
  await it("a CSV import adds the new rows once", async () => {
    eq([await askedFor("spends.csv", csv), $("importAskText").textContent.includes("1 筆")], [true, true], "one of two rows has no currency");
    $("importCurrency").value = "MOP";
    $("importConfirm").click(); $("importConfirm").click();
    await until(() => $("status").textContent.includes("新增 2"), "the import to end");
    eq((await stored()).map((r) => [r.vendor, r.amount, r.currency, r.source]).sort(), [["B", 7, "MOP", "csv"], [`Shop, "A"`, 12.5, "USD", "csv"], ["大家樂", 50, "HKD", "manual"]]);
    await importFile("spends.csv", csv);
    eq((await stored()).length, 3, "the second import");
  });
  await it("a file with nothing usable says so and adds nothing", async () => {
    await importFile("empty.json", "{}");
    eq([$("status").classList.contains("error"), (await stored()).length], [true, 3]);
  });
  await it("an export can be imported again with the same records", async () => {
    const { parseCSV } = await w.eval("import('/js/parser.js')");
    const pick = (list) => JSON.stringify(list.map((r) => [r.date, r.vendor, r.amount, r.currency, r.category, r.note || ""]).sort());
    eq(pick(parseCSV(await exported())), pick(await stored()));
  });
  await it("the tour preview shows sample data, blocks changes and puts the real records back", async () => {
    const before = [vendors(), await stored()];
    w.OneSpendsPreview.enter();
    eq([w.OneSpendsPreview.isActive(), vendors().includes("大家樂"), vendors().length > 3], [true, false, true], "sample data on screen");
    $("addBtn").click();
    eq($("spendDialog").open, false);
    await importFile("spends.csv", csv.replace(",B,", ",New,"));
    w.OneSpendsPreview.exit();
    eq([vendors(), await stored()], before);
  });
  await it("export then import keeps the default category 未分類 and a spend of 0", async () => {
    $("addBtn").click();
    await save({ vendor: "免費", amount: "0" });
    const { parseCSV } = await w.eval("import('/js/parser.js')");
    const back = parseCSV(await exported());
    eq([back.some((r) => r.category === "未分類"), back.length], [true, (await stored()).length]);
  });
});
summary();
