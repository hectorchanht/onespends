// The owner's five receipt rules (2026-10-26), one block each: derive, do not guess. Run: node tests/receipt-rules.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CURRENCIES, parseCSV, parseDateString, parseHTML, parseJSON, parseReceiptText } from "../js/parser.js";
import { summary, test } from "./helpers.mjs";

const scan = (...lines) => parseReceiptText(lines.join("\n"));

// Rule 1: the store's location decides the currency.
for (const [what, want, lines] of [
  ["Calgary postal code", "CAD", ["CORNER SHOP", "CALGARY, AB T2K 6K1", "TOTAL 31.48"]],
  ["Calgary by name only", "CAD", ["COSTCO", "N Calgary #56", "TOTAL 31.48"]],
  ["only a .ca web address", "CAD", ["MOUNTAIN MART", "TOTAL 31.48", "www.mountainmart.ca"]],
  ["only a .com.hk web address", "HKD", ["MOUNTAIN MART", "TOTAL 31.48", "www.mountainmart.com.hk"]],
  ["Taipei address", "TWD", ["好日子商店", "台北市大安區 1 號", "合計 120"]],
  ["Shanghai address with ¥", "CNY", ["好日子商店", "上海市静安区 1 号", "合计 ¥120.00", "合計 ¥120.00"]],
  ["a Japanese restaurant in Hong Kong", "HKD", ["日本料理 一番", "九龍彌敦道 1 號", "總計 120.00"]],
  ["Singapore, GST and an 8-digit phone", "SGD", ["KOPI SHOP", "Singapore 238801", "Tel: 6234 5678", "GST 9%", "TOTAL 12.50"]],
  ["only a .com.sg web address", "SGD", ["KOPI SHOP", "GST 9%", "TOTAL 12.50", "kopishop.com.sg"]],
  ["only a www .sg web address", "SGD", ["KOPI SHOP", "GST 9%", "TOTAL 12.50", "www.kopishop.sg"]],
  ["S$ and no address", "SGD", ["KOPI SHOP", "GST 9%", "TOTAL S$12.50"]],
  ["Malaysian company with GST", "MYR", ["LIGHTROOM GALLERY SDN BHD", "GST/TAX 6% RM 15.78", "TOTAL RM 278.80"]],
  ["RM and no address", "MYR", ["KEDAI KOPI", "GST 6%", "TOTAL RM 1,278.80"]],
  ["Perth, WA in Australia", "AUD", ["BOTTLE SHOP", "Perth, WA 6000 Australia", "GST 1.00", "TOTAL 11.00"]],
  ["Malaysian street and state, no country, no RM", "MYR", ["SYARIKAT GIN KEE", "NO 290, JALAN AIR PANAS", "GST 6% 0.51", "TOTAL 9.00"]],
  ["a 12-digit Malaysian GST number", "MYR", ["KEDAI KOPI", "GST ID : 000750673920", "TOTAL 9.00"]],
  ["Canadian GST 5% beside PST 7%", "CAD", ["CORNER SHOP", "GST 5% PST 7%", "PST 7% GST 5%", "TOTAL 31.48"]],
  ["an Australian business number", "AUD", ["BOTTLE SHOP", "ABN 51 824 753 556", "GST 1.00", "TOTAL 11.00"]],
  ["Macau address, HK$ price beside it", "MOP", ["手信店", "澳門新馬路 1 號", "Tel: 2857 1234", "總計 MOP 103.00", "HK$ 100.00"]],
  ["MOP on the total line only", "MOP", ["手信店", "TOTAL MOP 103.00"]],
  ["a の in a Hong Kong shop name", "HKD", ["味の屋", "旺角西洋菜街 1 號", "總計 120.00"]],
]) await test(`currency: ${what} -> ${want}`, () => assert.equal(scan(...lines).currency, want));

for (const [what, lines] of [
  ["Singapore noodles are a dish", ["NOODLE BAR", "SINGAPORE NOODLES 14.95", "TOTAL 14.95"]],
  ["a GST of 15%, which Canada does not have", ["DAIRY", "GST 15% 1.50", "TOTAL 11.00"]],
  ["goods from Australia", ["WINE CELLAR", "Product of Australia", "GST 1.00", "TOTAL 11.00"]],
  ["two of these countries on one receipt", ["TRADER", "Singapore", "Malaysia", "TOTAL 11.00"]],
  ["Australia and New Zealand", ["TRADER", "Australia New Zealand", "TOTAL 11.00"]],
  ["a mop and an audio cable", ["HARDWARE", "MOP 12.99", "AUDIO CABLE 5.00", "TOTAL 17.99"]],
  ["a Macau-style tea house", ["澳門茶餐廳", "電話: 2345 6789", "總計 52.00"]],
  ["no evidence", ["MYSTERY SHOP", "TOTAL 42.00"]],
]) await test(`currency: ${what} -> null, not a wrong one`, () => assert.equal(scan(...lines).currency, null));

await test("both currency pickers offer every currency the app stores, and no other", () => {
  const html = readFileSync(new URL("../app.html", import.meta.url), "utf8");
  for (const id of ["currency", "importCurrency"]) {
    const picker = html.match(new RegExp(`<select id="${id}"[\\s\\S]*?</select>`))[0];
    assert.deepEqual([...picker.matchAll(/value="([A-Z]{3})"/g)].map((m) => m[1]).sort(), [...CURRENCIES].sort(), id);
  }
});
await test("imports read the four currencies by code and by sign", () => {
  const read = (cell) => parseCSV(`date,vendor,amount,currency\n2026-10-24,A,1,${cell}\n`)[0].currency;
  assert.deepEqual(["SGD", "S$", "MYR", "RM", "aud", "A$", "MOP", "MOP$", "NZD"].map(read), ["SGD", "SGD", "MYR", "MYR", "AUD", "AUD", "MOP", "MOP", null]);
});

// Rule 2: the printed web address names the store, not the OCR of its logo.
for (const [what, want, lines] of [
  ["a garbled logo that still looks like a name", "Mountainmart", ["MQUNTRIN HART", "TOTAL $5.00", "WWW.MOUNTAINMART.CA"]],
  ["a zero read for an O", "Visions", ["VISI0NS ELEC", "TOTAL $5.00", "www.visions.ca"]],
  ["a slogan on the top line", "Partsource", ["Your Best Price", "TOTAL $5.00", "returns: partsource.ca/returns"]],
  ["a logo that agrees keeps its own spelling", "大家樂 Café de Coral", ["大家樂 Café de Coral", "總計 HK$70.00", "www.cafedecoral.com"]],
  ["a survey page is not the store", "SUBWAY", ["SUBWAY", "TOTAL 5.00", "www.tellsubway.com.my"]],
  ["a .com.my address in small print is not the store", "TIMES BOOKSTORES", ["TIMES BOOKSTORES", "TOTAL 5.00", "sales@tpg.com.my"]],
  // Real receipts of the SROIE set, by number.
  ["061: a survey page with another name", "NANDO'S,", ["NANDO'S,", "TOTAL 31.80", "WWW.HOWWASIT4YOU-MY.NET"]],
  ["147: the till supplier", "SUSHI MENTAI - NAHKOTA CHERAS", ["SUSHI MENTAI - NAHKOTA CHERAS", "TOTAL 31.80", "POWERED BY WWW.SISPOS.COM.MY"]],
  ["170: the till supplier, spaced", "ZEN AND COFFEE 28 S/B", ["ZEN AND COFFEE 28 S/B", "TOTAL 31.80", "POWERED BY ARMS F&B (WWW. ANMS-FNB . COM)"]],
  ["309: the mail address of the till software", "PASARAYA JALAL SDN BHD", ["PASARAYA JALAL SDN BHD", "EMAIL: SALES@SMART-ACC.COM", "TOTAL 31.80"]],
  ["383: a readable name and a foreign address", "GREEN LANE PHARMACY SDN BHD", ["GREEN LANE PHARMACY SDN BHD", "TOTAL 31.80", "FARMASI ALPHA.COM"]],
  ["173: a heading is not a name", "Dominos", ["TAX INVOICE", "TOTAL 31.80", "VISIT WWW.DOMINOS . COM . MY / TERMS"]],
  ["321: a greeting is not a name", "Familymart", ["WELCOME TO THE FAMILY", "TOTAL 31.80", "WWW.FAMILYMART.COM.MY"]],
  ["a slogan above the name the address repeats", "Partsource", ["Everything For Cars", "PARTSOURCE #712", "TOTAL 5.00", "www.partsource.ca"]],
  ["the shop's own address beside the supplier's", "Mountainmart", ["MQUNTRIN HART", "TOTAL 5.00", "WWW.MOUNTAINMART.CA", "Powered by www.sispos.com.my"]],
  ["no name and only the till supplier", null, ["店 oo =", "TOTAL 5.00", "Powered by:", "www.sispos.com.my"]],
  ["a social page is not the store", "Dank Cannabis", ["Dank Cannabis", "TOTAL $5.00", "www.facebook.com/dank"]],
  ["a Gmail address is not the store", "UNCLE NOODLE", ["UNCLE NOODLE", "TOTAL $5.00", "unclenoodle.yyc@gmail.com"]],
  ["TOTAL.CA$ is not a web address", "Kinjo", ["K4 Kinjo Districi", "TOTAL.CA$92.30"]],
  ["nothing readable and only a social page", null, ["店 oo =", "TOTAL $5.00", "www.instagram.com/shop"]],
]) await test(`store: ${what} -> ${want}`, () => assert.equal(scan(...lines).vendor, want));

// Rule 3: a record of 0 can be kept, for example an exchange.
for (const [what, want, lines] of [
  ["TOTAL 0.00", 0, ["VISIONS", "RETURN -268.00", "ITEM 268.00", "Total: 0.00"]],
  ["card slip AMOUNT $0.00", 0, ["VISIONS", "EXCHANGE", "RETURN -268.00", "ITEM 268.00", "AMOUNT: $0.00"]],
  ["合計 0 without decimals", 0, ["好日子商店", "退貨 -500", "商品 500", "合計 0"]],
  ["TAX AMOUNT 0.00 is not the total", 42, ["SHOP", "ITEM 42.00", "TAX AMOUNT 0.00"]],
  ["a discount total of 0 is not the total", 42, ["好日子商店", "商品 42.00", "折扣合計 0"]],
  ["CHANGE 0.00 is not the total", 42, ["SHOP", "ITEM 42.00", "CHANGE 0.00"]],
  ["AMOUNT 0.00 next to a real total", 42, ["SHOP", "TOTAL 42.00", "AMOUNT SAVED 0.00", "AMOUNT 0.00"]],
]) await test(`amount: ${what} -> ${want}`, () => assert.equal(scan(...lines).amount, want));

await test("a row of 0 is imported from CSV, JSON and an HTML table; an empty amount is not", () => {
  assert.deepEqual(parseCSV("date,vendor,amount\n2026-10-24,Visions,0.00\n2026-10-24,Blank,\n").map((r) => [r.vendor, r.amount]), [["Visions", 0]]);
  assert.deepEqual(parseJSON('[{"date":"2026-10-24","name":"Visions","amount":0},{"date":"2026-10-24","name":"Blank","amount":""}]').map((r) => [r.vendor, r.amount]), [["Visions", 0]]);
  assert.deepEqual(parseHTML("<table><tr><th>日付</th><th>商品名</th><th>金額</th></tr><tr><td>2026/10/24</td><td>交換</td><td>0円</td></tr></table>").map((r) => r.amount), [0]);
});

// Rule 4: every common date form. All of these are 24 October 2026.
for (const s of [
  "2026-10-24", "2026/10/24 14:32", "2026-10-24T14:32:05", "2026.10.24", "20261024", "20261024143205",
  "24/10/2026", "24-10-2026 14:32", "24.10.2026", "24 / 10 / 2026", "24/10/26",
  "10/24/2026", "10/24/2026 2:32 PM", "10-24-26 14:32",
  "Oct 24, 2026", "Sat 24 Oct 2026", "24 October, 2026", "24-Oct-26 14:32", "Oct 24, 26", "OCT 24 '26",
  "2026年10月24日", "2026 年 10 月 24 日 14:32", "２０２６年１０月２４日", "民國115年10月24日", "115年10月24日", "令和8年10月24日",
]) await test(`date: ${s}`, () => assert.equal(parseDateString(s), "2026-10-24"));

for (const s of ["10月24日", "Oct 24 14:32", "24 Oct 17:05", "115年11-12月", "2026年11-12月", "31/02/2026", "115/10/24", "403-274-5901"])
  await test(`date: ${s} has no full date -> null`, () => assert.equal(parseDateString(s), null));

// 05/10 reads both ways: the store's country decides.
for (const [where, line, want] of [
  ["Hong Kong", "香港九龍", "2026-10-05"], ["United Kingdom", "London SW1A 1AA", "2026-10-05"], ["nowhere known", "", "2026-10-05"],
  ["United States", "Denver, CO 80202", "2026-05-10"], ["Canada", "CALGARY, AB T2K 6K1", "2026-05-10"],
]) for (const d of ["05/10/2026", "05/10/2026 14:32", "05-10-26"])
  await test(`date: ${d}, store in ${where} -> ${want}`, () => assert.equal(scan("SHOP", line, d, "TOTAL 5.00").date, want));
await test("date: 02/01/2018 beside a Malaysian GST is 2 January", () => {
  assert.equal(scan("SYARIKAT GIN KEE", "NO 290, JALAN AIR PANAS", "02/01/2018", "GST 6% 0.51", "TOTAL 9.00").date, "2018-01-02");
});
await test("date: a day above 12 beats the country's order", () => {
  assert.equal(scan("SHOP", "Denver, CO 80202", "24/10/2026").date, "2026-10-24");
  assert.equal(scan("SHOP", "香港九龍", "10/24/2026").date, "2026-10-24");
});
await test("date: 26/10/24 is year first in Japan, China and Taiwan, day first in Hong Kong", () => {
  for (const place of ["〒100-0001 東京都", "上海市静安区", "台北市大安區"]) assert.equal(scan("SHOP", place, "26/10/24 14:32").date, "2026-10-24", place);
  assert.equal(scan("SHOP", "香港九龍", "26/10/24").date, "2024-10-26");
});
await test("date: 115/10/24 is a Taiwan year in Taiwan only", () => {
  assert.equal(scan("SHOP", "台北市大安區", "115/10/24").date, "2026-10-24");
  assert.equal(scan("SHOP", "香港九龍", "115/10/24").date, null);
});

// Rule 5: an unsure category is null, never a wrong one.
for (const [what, want, lines] of [
  ["a coffee shop", "餐飲", ["BLUE COFFEE", "TOTAL 5.00"]],
  ["a restaurant named in Chinese, its store name taken from the web address", "餐飲", ["翠華餐廳", "TOTAL 5.00", "www.tsuiwah.com"]],
  ["a supermarket", null, ["SAFEWAY", "TOTAL 5.00"]],
  ["a kitchenware shop", null, ["KITCHEN STUFF PLUS", "TOTAL 5.00"]],
  ["a shop one letter away from Shell", null, ["SHELF LIFE BOOKS", "TOTAL 5.00"]],
  ["a courier's fuel surcharge", null, ["FAST COURIER", "Fuel surcharge 2.00", "TOTAL 22.00"]],
]) await test(`category: ${what} -> ${want}`, () => assert.equal(scan(...lines).category, want));
await test("a shop one letter away from Shell keeps its own name", () => assert.equal(scan("SHELF LIFE BOOKS", "TOTAL 5.00").vendor, "SHELF LIFE BOOKS"));

await test("imports: no known category -> null; a known one and 未分類 are kept", () => {
  const csv = parseCSV("date,vendor,amount,category\n2026-10-24,A,1,Groceries\n2026-10-24,B,1,\n2026-10-24,C,1,餐飲\n2026-10-24,D,1,未分類\n");
  assert.deepEqual(csv.map((r) => r.category), [null, null, "餐飲", "未分類"]);
  assert.equal(parseJSON('[{"date":"2026-10-24","name":"A","amount":1}]')[0].category, null);
  assert.equal(parseHTML("<p>2026年10月18日</p><p>9,800円</p>")[0].category, null);
});

summary();
