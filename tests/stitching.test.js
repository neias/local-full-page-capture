// Unit tests for the pure tiling/stitching helpers in extension/background.js.
// Run: node --test tests/
//
// background.js is a service-worker script, not a module, so it is evaluated
// in a vm context with a do-nothing `chrome` stub; its top-level function
// declarations then become properties of that context.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadBackground() {
  // Any property is another callable stub, so chrome.x.y.addListener(...) works.
  const stub = () =>
    new Proxy(function () {}, {
      get: (_t, prop) => (prop === "then" ? undefined : stub()),
      apply: () => stub(),
    });
  const ctx = vm.createContext({
    chrome: stub(),
    importScripts: () => {},
    console,
    setTimeout,
    clearTimeout,
    crypto: globalThis.crypto,
  });
  const src = fs.readFileSync(path.join(__dirname, "..", "extension", "background.js"), "utf8");
  vm.runInContext(src, ctx, { filename: "background.js" });
  return ctx;
}

const bg = loadBackground();

// A fake column sample (see sampleColumns): n columns × h rows of RGBA.
function sig(rows, n = 4) {
  const h = rows.length;
  const data = new Uint8ClampedArray(n * h * 4);
  rows.forEach((v, r) => {
    for (let i = 0; i < n; i++) {
      const p = (r * n + i) * 4;
      data[p] = data[p + 1] = data[p + 2] = v;
      data[p + 3] = 255;
    }
  });
  return { n, h, data };
}

// Hashed grey levels: neighbouring rows differ a lot, so content only matches
// itself at the right offset (a smooth ramp would match when shifted).
function grey(i) {
  // murmur3 finalizer
  let x = i + 1;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return (x ^ (x >>> 16)) & 255;
}
const content = (from, len) => Array.from({ length: len }, (_, i) => grey(from + i));

test("deviceRect scales and clamps the crop into the bitmap", () => {
  const r = bg.deviceRect({ left: 10, top: 20, width: 100, height: 50 }, 2, { width: 150, height: 1000 });
  assert.deepEqual({ ...r }, { x: 20, y: 40, w: 130, h: 100 });
});

test("matchBands finds a sticky header and footer", () => {
  const header = [200, 200, 200];
  const footer = [90, 90];
  const a = sig([...header, ...content(0, 20), ...footer]);
  const b = sig([...header, ...content(10, 20), ...footer]);
  const bands = bg.matchBands(a, b);
  assert.equal(bands.top, 3);
  assert.equal(bands.bottom, 2);
});

test("matchBands finds nothing when content simply scrolls", () => {
  const a = sig(content(0, 30));
  const b = sig(content(12, 30));
  assert.deepEqual({ ...bg.matchBands(a, b) }, { top: 0, bottom: 0 });
});

test("registerShift returns 0 when content moved by exactly the scroll delta", () => {
  const page = content(0, 400);
  const a = sig(page.slice(0, 200));
  const b = sig(page.slice(100, 300));
  assert.equal(bg.registerShift(a, b, 100, 0, 0), 0);
});

test("registerShift corrects a layout shift", () => {
  // The page scrolled 100 rows but content above collapsed by 7, so tile b
  // actually starts 107 rows further down.
  const page = content(0, 400);
  const a = sig(page.slice(0, 200));
  const b = sig(page.slice(107, 307));
  assert.equal(bg.registerShift(a, b, 100, 0, 0), 7);
});

test("planRows trims repeated bars but never more than the overlap", () => {
  const h = 100;
  const tiles = [
    { T: 0, pinTop: 0, pinBottom: 10, bandTop: 0, bandBottom: 10 },
    { T: 60, pinTop: 15, pinBottom: 10, bandTop: 15, bandBottom: 10 },
    { T: 120, pinTop: 15, pinBottom: 0, bandTop: 15, bandBottom: 0 },
  ];
  const plan = bg.planRows(tiles, h);
  // Header kept on the first tile, footer on the last.
  assert.equal(plan.from[0], 0);
  assert.equal(plan.to[2], h);
  // Middle seams drop the header (15) and footer (10).
  assert.equal(plan.from[1], 15);
  assert.equal(plan.to[0], 90);
  assert.equal(plan.total, 220);
  // Coverage: every canvas row is drawn by some tile.
  for (let y = 0; y < plan.total; y++) {
    const covered = tiles.some((_, i) => y >= plan.T[i] + plan.from[i] && y < plan.T[i] + plan.to[i]);
    assert.ok(covered, `row ${y} is not covered`);
  }
});

test("planRows clamps bars larger than the overlap", () => {
  const h = 100;
  const tiles = [
    { T: 0, pinTop: 0, pinBottom: 0, bandTop: 0, bandBottom: 40 },
    { T: 80, pinTop: 0, pinBottom: 0, bandTop: 40, bandBottom: 0 },
  ];
  const plan = bg.planRows(tiles, h);
  // Overlap is 20 rows; trimming must stay within it.
  assert.ok(plan.from[1] + (h - plan.to[0]) <= 20);
  for (let y = 0; y < plan.total; y++) {
    const covered = tiles.some((_, i) => y >= plan.T[i] + plan.from[i] && y < plan.T[i] + plan.to[i]);
    assert.ok(covered, `row ${y} is not covered`);
  }
});
