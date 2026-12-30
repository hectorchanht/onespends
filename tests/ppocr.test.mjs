// The image and text steps around the PP-OCRv5 models (js/ppocr.js), without the models. Run: node tests/ppocr.test.mjs
import assert from "node:assert/strict";
import { clusterRows, convexHull, ctcGreedyDecode, dbPostProcess, minAreaRect, resizeBilinear, rotate180, rotate90ccw, sortDetBoxes, unclipBox, warpQuad } from "../js/ppocr.js";
import { summary, test } from "./helpers.mjs";

const image = (rows) => ({ width: rows[0].length, height: rows.length, data: Uint8ClampedArray.from(rows.flat().flatMap((v) => [v, v, v, 255])) });
const gray = ({ data, width, height }) => Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => data[(y * width + x) * 4]));
const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];

await test("rotations turn the right way", () => {
  const img = image([[1, 2, 3], [4, 5, 6]]);
  assert.deepEqual(gray(rotate90ccw(img)), [[3, 6], [2, 5], [1, 4]]);
  assert.deepEqual(gray(rotate180(img)), [[6, 5, 4], [3, 2, 1]]);
});
await test("resize keeps a flat picture flat and averages when it halves", () => {
  assert.deepEqual(gray(resizeBilinear(image([[9, 9], [9, 9]]), 3, 1)), [[9, 9, 9]]);
  assert.deepEqual(gray(resizeBilinear(image([[0, 100], [100, 200]]), 1, 1)), [[100]]);
});
await test("a straight crop copies its pixels", () => {
  const img = image(Array.from({ length: 6 }, (_, y) => Array.from({ length: 6 }, (_, x) => y * 10 + x)));
  assert.deepEqual(gray(warpQuad(img, rect(2, 1, 3, 2), 3, 2)), [[12, 13, 14], [22, 23, 24]]);
});
await test("hull and smallest rectangle, also for a tilted box", () => {
  assert.equal(convexHull([...rect(0, 0, 4, 4), [2, 2], [2, 0]]).length, 4);
  const sides = (pts) => { const { width, height } = minAreaRect(pts); return [width, height].map((v) => Math.round(v * 1000) / 1000).sort((a, b) => a - b); };
  assert.deepEqual(sides(rect(0, 0, 10, 4)), [4, 10]);
  assert.deepEqual(sides([[0, 0], [8, 6], [5, 10], [-3, 4]]), [5, 10]); // 10 x 5, turned
  assert.deepEqual(sides([[3, 3]]), [0, 0]);
});
await test("a text box grows by area x ratio / perimeter on each side", () => {
  const d = (100 * 20 * 1.6) / 240;
  unclipBox(rect(50, 50, 100, 20), 1.6).flat().forEach((v, i) => assert.ok(Math.abs(v - [50 - d, 50 - d, 150 + d, 50 - d, 150 + d, 70 + d, 50 - d, 70 + d][i]) < 1e-9));
});
await test("the score map gives one box for each text line, in picture size; faint spots and dots are dropped", () => {
  const w = 100, h = 60, prob = new Float32Array(w * h);
  const paint = (x0, y0, bw, bh, p) => { for (let y = y0; y < y0 + bh; y++) for (let x = x0; x < x0 + bw; x++) prob[y * w + x] = p; };
  paint(10, 10, 60, 8, 0.9); paint(10, 35, 30, 8, 0.9);
  paint(60, 35, 30, 8, 0.4); // over the pixel limit, under the box limit
  paint(90, 5, 1, 1, 0.9);
  const boxes = dbPostProcess(prob, w, h, w * 2, h * 2);
  assert.equal(boxes.length, 2);
  for (const [box, [x, y, bw, bh]] of [[boxes[0], [20, 20, 120, 16]], [boxes[1], [20, 70, 60, 16]]]) {
    const xs = box.map((p) => p[0]), ys = box.map((p) => p[1]);
    assert.ok(Math.min(...xs) <= x && Math.max(...xs) >= x + bw && Math.min(...ys) <= y && Math.max(...ys) >= y + bh, JSON.stringify(box));
  }
  assert.deepEqual(dbPostProcess(new Float32Array(w * h), w, h, w, h), []);
});
await test("boxes are read line by line, left to right", () => {
  const [a, b, c] = [rect(100, 12, 20, 10), rect(5, 15, 20, 10), rect(5, 60, 20, 10)];
  assert.deepEqual(sortDetBoxes([c, a, b]), [b, a, c]);
});
await test("decoding drops blanks and repeats, and keeps a real double letter", () => {
  const steps = [1, 1, 0, 1, 2, 2, 0], C = 3;
  const logits = new Float32Array(steps.length * C);
  steps.forEach((c, t) => { logits[t * C + c] = 0.5; });
  assert.deepEqual(ctcGreedyDecode(logits, steps.length, C, ["", "A", "B"]), { text: "AAB", score: 0.5 });
  assert.deepEqual(ctcGreedyDecode(new Float32Array([1, 0, 0]), 1, 3, ["", "A", "B"]), { text: "", score: 0 });
});
await test("a label and its price on one line stay on one line of text", () => {
  const items = [
    { txt: "$48.50", box: rect(200, 53, 40, 20) }, { txt: "合計", box: rect(10, 50, 40, 20) },
    { txt: "大家樂", box: rect(10, 10, 80, 20) }, { txt: "2026-10-01", box: rect(10, 90, 80, 20) },
  ];
  assert.equal(clusterRows(items), "大家樂\n合計 $48.50\n2026-10-01");
  assert.equal(clusterRows([]), "");
});
summary();
