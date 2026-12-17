"use strict";
const assert = require("node:assert");
const { solveExact, splitTasks, solveSubtree, _internals } = require("../exact-solver.js");
const SettingsUtils = require("../settings-utils.js");

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log("ok -", name);
}
const item = (w, d, h, r = true) =>
  ({ width: w, depth: d, height: h, allowRotation: r, label: "x", volume: w * d * h });

function legacyCanPack(container, items, stability, target) {
  const { width: W, depth: D, height: H } = container;
  function orientations(it) {
    const raw = it.allowRotation === false
      ? [[it.width, it.depth, it.height]]
      : [[it.width, it.depth, it.height], [it.width, it.height, it.depth],
         [it.depth, it.width, it.height], [it.depth, it.height, it.width],
         [it.height, it.width, it.depth], [it.height, it.depth, it.width]];
    return [...new Map(raw.map(o => [o.join("x"), o])).values()];
  }
  const overlaps = (a, b) =>
    a.x < b.x + b.w && a.x + a.w > b.x &&
    a.y < b.y + b.d && a.y + a.d > b.y &&
    a.z < b.z + b.h && a.z + a.h > b.z;
  function supported(bin, c) {
    if (!stability || c.z <= 1e-6) return true;
    const rects = bin.filter(b => Math.abs(b.z + b.h - c.z) <= 1e-6)
      .map(b => ({
        x: Math.max(c.x, b.x), y: Math.max(c.y, b.y),
        x2: Math.min(c.x + c.w, b.x + b.w), y2: Math.min(c.y + c.d, b.y + b.d)
      })).filter(r => r.x2 > r.x && r.y2 > r.y);
    const xs = [...new Set([c.x, c.x + c.w, ...rects.flatMap(r => [r.x, r.x2])])]
      .sort((a, b) => a - b);
    const ys = [...new Set([c.y, c.y + c.d, ...rects.flatMap(r => [r.y, r.y2])])]
      .sort((a, b) => a - b);
    let area = 0;
    for (let i = 0; i < xs.length - 1; i++) {
      for (let j = 0; j < ys.length - 1; j++) {
        const cx = (xs[i] + xs[i + 1]) / 2, cy = (ys[j] + ys[j + 1]) / 2;
        if (rects.some(r => cx >= r.x && cx <= r.x2 && cy >= r.y && cy <= r.y2)) {
          area += (xs[i + 1] - xs[i]) * (ys[j + 1] - ys[j]);
        }
      }
    }
    return area >= c.w * c.d - 1e-6;
  }
  function canPlace(bin, c) {
    if (c.x + c.w > W + 1e-6 || c.y + c.d > D + 1e-6 || c.z + c.h > H + 1e-6) {
      return false;
    }
    return !bin.some(b => overlaps(c, b)) && supported(bin, c);
  }
  function positions(bin) {
    const res = [{ x: 0, y: 0, z: 0 }];
    for (const b of bin) {
      res.push(
        { x: b.x + b.w, y: b.y, z: b.z }, { x: b.x, y: b.y + b.d, z: b.z },
        { x: b.x, y: b.y, z: b.z + b.h }, { x: b.x + b.w, y: b.y + b.d, z: b.z },
        { x: b.x + b.w, y: b.y, z: b.z + b.h }, { x: b.x, y: b.y + b.d, z: b.z + b.h },
        { x: b.x + b.w, y: b.y + b.d, z: b.z + b.h });
    }
    return [...new Map(res.map(p => [`${p.x},${p.y},${p.z}`, p])).values()];
  }
  const bins = [];
  function search(rest) {
    if (!rest.length) return true;
    const seen = new Set();
    for (let i = 0; i < rest.length; i++) {
      const it = rest[i];
      const sig = `${it.width}x${it.depth}x${it.height}:${it.allowRotation}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      const restAfter = rest.filter((_, j) => j !== i);
      const placements = [];
      for (let bi = 0; bi < bins.length; bi++) {
        for (const [w, d, h] of orientations(it)) {
          for (const p of positions(bins[bi])) {
            const c = { ...p, w, d, h };
            if (canPlace(bins[bi], c)) placements.push([bi, c]);
          }
        }
      }
      if (bins.length < target) {
        for (const [w, d, h] of orientations(it)) {
          const c = { x: 0, y: 0, z: 0, w, d, h };
          if (canPlace([], c)) placements.push([bins.length, c]);
        }
      }
      for (const [bi, c] of placements) {
        if (bi === bins.length) bins.push([]);
        bins[bi].push(c);
        if (search(restAfter)) return true;
        bins[bi].pop();
        if (!bins[bi].length && bi === bins.length - 1) bins.pop();
      }
    }
    return false;
  }
  return search([...items]);
}

function bruteForceMinBins(container, items, stability, step) {
  const { width: W, depth: D, height: H } = container;
  function orientations(it) {
    const raw = it.allowRotation === false
      ? [[it.width, it.depth, it.height]]
      : [[it.width, it.depth, it.height], [it.width, it.height, it.depth],
         [it.depth, it.width, it.height], [it.depth, it.height, it.width],
         [it.height, it.width, it.depth], [it.height, it.depth, it.width]];
    return [...new Map(raw.map(o => [o.join("x"), o])).values()]
      .filter(([w, d, h]) => w <= W && d <= D && h <= H);
  }
  if (items.some(it => orientations(it).length === 0)) return Infinity;
  const overlaps = (a, b) =>
    a.x < b.x + b.w - 1e-9 && a.x + a.w > b.x + 1e-9 &&
    a.y < b.y + b.d - 1e-9 && a.y + a.d > b.y + 1e-9 &&
    a.z < b.z + b.h - 1e-9 && a.z + a.h > b.z + 1e-9;
  function supported(bin, c) {
    if (!stability || c.z <= 1e-9) return true;
    for (let x = c.x; x < c.x + c.w - 1e-9; x += step) {
      for (let y = c.y; y < c.y + c.d - 1e-9; y += step) {
        const cx = x + step / 2, cy = y + step / 2;
        const ok = bin.some(b => Math.abs(b.z + b.h - c.z) <= 1e-9 &&
          cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.d);
        if (!ok) return false;
      }
    }
    return true;
  }
  function canPack(k) {
    const bins = Array.from({ length: k }, () => []);
    const order = [...items].sort((a, b) =>
      b.width * b.depth * b.height - a.width * a.depth * a.height);
    function dfs2(i) {
      if (i === order.length) {
        return bins.every(bin => bin.every(c => supported(bin, c)));
      }
      const it = order[i];
      let triedEmpty = false;
      for (let bi = 0; bi < k; bi++) {
        if (bins[bi].length === 0) {
          if (triedEmpty) continue;
          triedEmpty = true;
        }
        for (const [w, d, h] of orientations(it)) {
          for (let z = 0; z + h <= H + 1e-9; z += step) {
            for (let y = 0; y + d <= D + 1e-9; y += step) {
              for (let x = 0; x + w <= W + 1e-9; x += step) {
                const c = { x, y, z, w, d, h };
                if (bins[bi].some(b => overlaps(c, b))) continue;
                bins[bi].push(c);
                if (dfs2(i + 1)) return true;
                bins[bi].pop();
              }
            }
          }
        }
      }
      return false;
    }
    return dfs2(0);
  }
  for (let k = 1; k <= items.length; k++) {
    if (canPack(k)) return k;
  }
  return items.length;
}

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

check("counterexample: pinwheel (legacy fails, new solver proves 1)", () => {
  const container = { width: 5, depth: 5, height: 1 };
  const items = [item(3, 2, 1), item(3, 2, 1), item(3, 2, 1), item(3, 2, 1)];
  const witness = [
    { x: 0, y: 0, z: 0, w: 2, d: 3, h: 1 },
    { x: 2, y: 0, z: 0, w: 3, d: 2, h: 1 },
    { x: 3, y: 2, z: 0, w: 2, d: 3, h: 1 },
    { x: 0, y: 3, z: 0, w: 3, d: 2, h: 1 }
  ];
  for (let i = 0; i < 4; i++) {
    assert(witness[i].x + witness[i].w <= 5 && witness[i].y + witness[i].d <= 5);
    for (let j = i + 1; j < 4; j++) {
      const a = witness[i], b = witness[j];
      assert(!(a.x < b.x + b.w && a.x + a.w > b.x &&
               a.y < b.y + b.d && a.y + a.d > b.y), "witness overlaps");
    }
  }
  assert.strictEqual(legacyCanPack(container, items, true, 1), false);
  assert.strictEqual(legacyCanPack(container, items, false, 1), false);
  for (const stability of [true, false]) {
    const r = solveExact(container, items, { stability, timeLimitMs: 10000 });
    assert.strictEqual(r.bins.length, 1);
    assert.strictEqual(r.proved, true);
    assert.strictEqual(r.lowerBound, 1);
    assert.strictEqual(r.upperBound, 1);
  }
});

check("basic cases", () => {
  let r = solveExact({ width: 4, depth: 4, height: 4 }, [], {});
  assert.strictEqual(r.bins.length, 0);
  assert.strictEqual(r.proved, true);
  r = solveExact({ width: 4, depth: 4, height: 4 }, [item(5, 1, 1)], {});
  assert.strictEqual(r.impossible.length, 1);
  assert.strictEqual(r.proved, true);
  r = solveExact({ width: 4, depth: 4, height: 4 }, [item(4, 4, 1)], {});
  assert.strictEqual(r.bins.length, 1);
  r = solveExact({ width: 4, depth: 4, height: 4 }, [item(1, 1, 5, false)], {});
  assert.strictEqual(r.impossible.length, 1);
  r = solveExact({ width: 1, depth: 1, height: 1 },
    [item(0.5, 1, 1), item(0.5, 1, 1)], { stability: true });
  assert.strictEqual(r.bins.length, 1);
  assert.strictEqual(r.proved, true);
  r = solveExact({ width: 6, depth: 4, height: 2 },
    [item(3, 4, 1, false), item(3, 4, 1, false), item(6, 4, 1, false)],
    { stability: true });
  assert.strictEqual(r.bins.length, 1);
  assert.strictEqual(r.proved, true);
  const cont = { width: 4, depth: 4, height: 2 };
  const items = [item(4, 3, 1, false), item(3, 4, 1, false)];
  r = solveExact(cont, items, { stability: false });
  assert.strictEqual(r.bins.length, 1);
  r = solveExact(cont, items, { stability: true });
  assert.strictEqual(r.bins.length, 2);
  assert.strictEqual(r.proved, true);
});

check("random small instances vs brute force (stability on/off)", () => {
  const rand = rng(20261217);
  let compared = 0;
  for (let trial = 0; trial < 60; trial++) {
    const W = 3 + Math.floor(rand() * 3);
    const D = 3 + Math.floor(rand() * 3);
    const H = 3 + Math.floor(rand() * 3);
    const n = 3 + Math.floor(rand() * 4);
    const items = [];
    for (let i = 0; i < n; i++) {
      items.push(item(
        1 + Math.floor(rand() * 3),
        1 + Math.floor(rand() * 3),
        1 + Math.floor(rand() * 3),
        rand() < 0.7
      ));
    }
    const container = { width: W, depth: D, height: H };
    for (const stability of [true, false]) {
      const expected = bruteForceMinBins(container, items, stability, 1);
      const r = solveExact(container, items, { stability, timeLimitMs: 20000 });
      if (expected === Infinity) {
        assert(r.impossible.length > 0,
          `trial ${trial}: expected impossible, got ${JSON.stringify(r.bins.length)}`);
      } else {
        assert.strictEqual(r.proved, true,
          `trial ${trial} stability=${stability}: not proved`);
        assert.strictEqual(r.bins.length, expected,
          `trial ${trial} stability=${stability}: solver=${r.bins.length} brute=${expected} ` +
          `container=${W}x${D}x${H} items=${JSON.stringify(items.map(i => [i.width, i.depth, i.height, i.allowRotation]))}`);
        assert.strictEqual(r.lowerBound, expected);
        assert.strictEqual(r.upperBound, expected);
      }
      compared++;
    }
  }
  console.log(`  (${compared} instances compared)`);
});

check("random tiny instances vs half-grid brute force", () => {
  const rand = rng(777);
  let compared = 0;
  for (let trial = 0; trial < 25; trial++) {
    const container = { width: 3, depth: 3, height: 3 };
    const n = 3 + Math.floor(rand() * 2);
    const items = [];
    for (let i = 0; i < n; i++) {
      items.push(item(
        1 + Math.floor(rand() * 2),
        1 + Math.floor(rand() * 2),
        1 + Math.floor(rand() * 2),
        rand() < 0.7
      ));
    }
    for (const stability of [true, false]) {
      const expected = bruteForceMinBins(container, items, stability, 0.5);
      const r = solveExact(container, items, { stability, timeLimitMs: 20000 });
      if (expected !== Infinity) {
        assert.strictEqual(r.bins.length, expected,
          `trial ${trial} stability=${stability}`);
        assert.strictEqual(r.proved, true);
      }
      compared++;
    }
  }
  console.log(`  (${compared} instances compared)`);
});

check("anytime: tiny time limit reports unproved with LB<=OPT<=UB", () => {
  const container = { width: 5, depth: 5, height: 1 };
  const items = [item(3, 2, 1), item(3, 2, 1), item(3, 2, 1), item(3, 2, 1)];
  const r = solveExact(container, items, { stability: true, timeLimitMs: 0 });
  assert.strictEqual(r.proved, false);
  assert.strictEqual(r.timedOut, true);
  assert.strictEqual(r.lowerBound, 1);
  assert(r.upperBound >= 1 && r.upperBound <= 4);
  assert.strictEqual(r.bins.length, r.upperBound);
  const r2 = solveExact(container, items, { stability: true, timeLimitMs: 60000 });
  assert.strictEqual(r2.proved, true);
  assert(r2.lowerBound >= r.lowerBound);
  assert(r2.upperBound <= r.upperBound);

  const rand = rng(42);
  const big = [];
  for (let i = 0; i < 14; i++) {
    big.push(item(
      3 + Math.floor(rand() * 4),
      3 + Math.floor(rand() * 4),
      3 + Math.floor(rand() * 4)
    ));
  }
  const r3 = solveExact({ width: 10, depth: 10, height: 10 }, big,
    { stability: true, timeLimitMs: 60000 });
  assert(r3.lowerBound <= r3.upperBound);
  assert.strictEqual(r3.bins.length, r3.upperBound);
  console.log(`  (big instance: LB=${r3.lowerBound} UB=${r3.upperBound} proved=${r3.proved} nodes=${r3.nodes})`);
});

check("regression: clique LB must not apply under stability", () => {
  const container = { width: 4, depth: 4, height: 2 };
  const items = [item(4, 3, 1, false), item(3, 4, 1, false), item(3, 1, 1, false)];
  const r = solveExact(container, items, { stability: true, timeLimitMs: 10000 });
  assert.strictEqual(r.bins.length, 1);
  assert.strictEqual(r.proved, true);
  assert.strictEqual(r.lowerBound, 1);
  assert.strictEqual(r.upperBound, 1);

  const r2 = solveExact(container,
    [item(3, 3, 2), item(3, 3, 2), item(3, 3, 2)],
    { stability: false, timeLimitMs: 10000 });
  assert.strictEqual(r2.bins.length, 3);
  assert.strictEqual(r2.proved, true);
});

check("regression: decimal dimensions are exact, never silently snapped", () => {
  const cube = { width: 1, depth: 1, height: 1 };
  let r = solveExact(cube,
    [item(0.50000009, 1, 1), item(0.50000009, 1, 1)],
    { stability: true, timeLimitMs: 10000 });
  assert.strictEqual(r.bins.length, 2);
  assert.strictEqual(r.proved, true);
  assert.strictEqual(r.roundedInput, false);
  r = solveExact({ width: "1", depth: "1", height: "1" },
    [{ width: "0.50000009", depth: "1", height: "1", allowRotation: true },
     { width: "0.50000009", depth: "1", height: "1", allowRotation: true }],
    { stability: true, timeLimitMs: 10000 });
  assert.strictEqual(r.bins.length, 2);
  assert.strictEqual(r.proved, true);
  r = solveExact(cube, [item(1.000001, 1, 1)], { stability: true });
  assert.strictEqual(r.impossible.length, 1);
  assert.strictEqual(r.proved, true);
  assert.strictEqual(r.roundedInput, false);
  r = solveExact(cube,
    [item(0.5000000000001, 1, 1), item(0.5000000000001, 1, 1)],
    { stability: true, timeLimitMs: 10000 });
  assert.strictEqual(r.roundedInput, true);
  assert.strictEqual(r.proved, false);
  assert.strictEqual(r.exact, false);
});

check("regression: solver API rejects invalid dimensions", () => {
  const cube = { width: 1, depth: 1, height: 1 };
  for (const bad of [0, -1, NaN, Infinity, -Infinity, "abc", "", null, undefined]) {
    assert.throws(
      () => solveExact(cube, [item(bad, 1, 1)], {}),
      undefined, `dimension ${String(bad)} must be rejected`);
    assert.throws(
      () => solveExact({ width: bad, depth: 1, height: 1 }, [item(1, 1, 1)], {}),
      undefined, `container dimension ${String(bad)} must be rejected`);
  }
  assert.throws(() => solveExact(cube, [item(1, 1, 1)], { timeLimitMs: -1 }));
  assert.throws(() => solveExact(cube, [item(1, 1, 1)], { timeLimitMs: NaN }));
});

check("regression: huge scale uses exact BigInt volume/area arithmetic", () => {
  let r = solveExact(
    { width: 1000003, depth: 1000003, height: 1000003 },
    [item(1000003, 1000003, 1000003)], { stability: true });
  assert.strictEqual(r.bins.length, 1);
  assert.strictEqual(r.proved, true);
  assert.strictEqual(r.lowerBound, 1);

  const cont = { W: 300001, D: 300001, H: 300001,
    dims: [300001, 300001, 300001],
    volume: 300001n * 300001n * 300001n, index: 0 };
  const types = [{
    dims: [300001, 300001, 150000], allowRotation: false,
    orientations: [[300001, 300001, 150000]],
    volume: 300001n * 300001n * 150000n,
    indices: [0, 1], count: 2, typeIndex: 0
  }];
  const res = _internals.decideCandidates(
    [cont], [0], types, [0], [0], [0, 150000], true,
    Date.now() + 5000, { nodes: 0 }, null);
  assert.strictEqual(res.status, "feasible");

  const ok = _internals.validateBins([[
    { x: 0, y: 0, z: 0, w: 50000003, d: 100000007, h: 1 },
    { x: 50000003, y: 0, z: 0, w: 50000004, d: 100000007, h: 1 },
    { x: 0, y: 0, z: 1, w: 100000007, d: 100000007, h: 1 }
  ]], [0], [{ W: 100000007, D: 100000007, H: 2 }], true);
  assert.strictEqual(ok, true);
});

check("regression: time limit bounds setup phases (1000 items)", () => {
  const items = Array.from({ length: 1000 }, () => item(1, 1, 1));
  const started = Date.now();
  const r = solveExact({ width: 10, depth: 10, height: 10 }, items,
    { stability: true, timeLimitMs: 100 });
  const elapsed = Date.now() - started;
  assert(elapsed < 5000, `elapsed ${elapsed}ms must be bounded`);
  assert(r.lowerBound <= r.upperBound);
  assert.strictEqual(r.bins.length, r.upperBound);
  if (!r.proved) assert.strictEqual(r.timedOut, true);

  const options = Array.from({ length: 200 }, () => [1, 2, 3]);
  assert.strictEqual(
    _internals.candidateCoordinates(options, 1000, true, Date.now() - 1),
    null);
});

check("performance regression: random 10 boxes in 400 cube proves 1 bin", () => {
  let seed = 42;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const items = [];
  for (let i = 0; i < 10; i++) {
    items.push(item(
      100 + Math.floor(rnd() * 100),
      100 + Math.floor(rnd() * 100),
      100 + Math.floor(rnd() * 100)));
  }
  const started = Date.now();
  const r = solveExact({ width: 400, depth: 400, height: 400 }, items,
    { stability: true, timeLimitMs: 10000 });
  const elapsed = Date.now() - started;
  assert.strictEqual(r.proved, true);
  assert.strictEqual(r.bins.length, 1);
  assert(elapsed < 5000, `elapsed ${elapsed}ms`);
});

check("regression: support by multiple disjoint supporters", () => {
  const bin = [
    { x: 0, y: 0, z: 0, w: 2, d: 4, h: 1 },
    { x: 2, y: 0, z: 0, w: 2, d: 4, h: 1 }
  ];
  assert.strictEqual(
    _internals.isSupported(bin, { x: 0, y: 0, z: 1, w: 4, d: 4, h: 1 }), true);
  assert.strictEqual(
    _internals.isSupported(bin, { x: 1, y: 0, z: 1, w: 4, d: 4, h: 1 }), false);
  assert.strictEqual(
    _internals.isSupported(bin, { x: 0, y: 0, z: 2, w: 4, d: 4, h: 1 }), false);
});

check("regression: embedded Blob worker source is in sync and runs", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const root = path.join(__dirname, "..");
  const solver = fs.readFileSync(path.join(root, "exact-solver.js"), "utf8");
  const worker = fs.readFileSync(path.join(root, "exact-worker.js"), "utf8")
    .replace(/^importScripts\("exact-solver\.js"\);\n/m, "");
  const embedded = fs.readFileSync(
    path.join(root, "exact-worker-source.js"), "utf8");
  const windowObj = {};
  new Function("window", embedded)(windowObj);
  assert.strictEqual(windowObj.EXACT_WORKER_SOURCE, solver + "\n" + worker);

  const messages = [];
  const selfObj = { postMessage: m => messages.push(m) };
  new Function("self", windowObj.EXACT_WORKER_SOURCE)(selfObj);
  selfObj.onmessage({
    data: {
      container: { width: 5, depth: 5, height: 1 },
      items: [item(3, 2, 1), item(3, 2, 1), item(3, 2, 1), item(3, 2, 1)],
      stability: true,
      timeLimitMs: 10000
    }
  });
  const result = messages.find(m => m.type === "result");
  assert(result, "worker must post a result");
  assert.strictEqual(result.result.proved, true);
  assert.strictEqual(result.result.bins.length, 1);
});

check("regression: quantity is expanded, not silently ignored", () => {
  const container = { width: 5, depth: 5, height: 1 };
  const withQty = solveExact(container,
    [{ ...item(3, 2, 1), quantity: 4 }],
    { stability: true, timeLimitMs: 10000 });
  assert.strictEqual(withQty.proved, true);
  assert.strictEqual(withQty.bins.length, 1);
  assert.strictEqual(withQty.bins.flat().length, 4);
  for (const q of [0, -1, 1.5, "2", NaN]) {
    assert.throws(() => solveExact(container,
      [{ ...item(3, 2, 1), quantity: q }], { timeLimitMs: 1000 }));
  }
});

check("regression: user settings case (19 items after quantity expansion)", () => {
  const container = { width: 400, depth: 400, height: 400 };
  const items = [
    { ...item(200, 150, 100), quantity: 2 },
    { ...item(169, 122, 161), quantity: 2 },
    { ...item(139, 140, 133), quantity: 5 },
    item(171, 144, 155), item(120, 124, 109), item(172, 132, 102),
    item(146, 127, 175), item(200, 170, 153), item(187, 153, 119),
    item(170, 127, 104), item(186, 153, 183), item(185, 117, 162),
    item(119, 167, 179)
  ];
  for (const stability of [false, true]) {
    const r = solveExact(container, items,
      { stability, timeLimitMs: 5000 });
    assert.strictEqual(r.bins.flat().length, 19,
      "quantity 展開後の 19 個すべてが配置されること");
    assert.strictEqual(r.lowerBound, 1);
    assert.strictEqual(r.upperBound, 2);
    assert(r.lowerBound <= r.upperBound);
    if (r.proved) assert.strictEqual(r.bins.length, r.lowerBound);
  }
});

check("multi-size containers: count first, then total volume", () => {
  const containers = [
    { name: "S", width: 4, depth: 4, height: 4 },
    { name: "L", width: 8, depth: 4, height: 4 }
  ];
  const r = solveExact(containers,
    [{ ...item(4, 4, 4), quantity: 2 }],
    { stability: true, timeLimitMs: 10000 });
  assert.strictEqual(r.proved, true);
  assert.strictEqual(r.bins.length, 1);
  assert.strictEqual(r.binContainers[0].name, "L");

  const tie = solveExact([
    { name: "A", width: 5, depth: 4, height: 4 },
    { name: "B", width: 4, depth: 4, height: 4 }
  ], [item(4, 4, 4)], { stability: false, timeLimitMs: 10000 });
  assert.strictEqual(tie.proved, true);
  assert.strictEqual(tie.bins.length, 1);
  assert.strictEqual(tie.binContainers[0].name, "B");
  assert.strictEqual(tie.totalVolume, 64);

  const mixed = solveExact(containers,
    [item(8, 4, 4), item(4, 4, 4)],
    { stability: true, timeLimitMs: 10000 });
  assert.strictEqual(mixed.proved, true);
  assert.strictEqual(mixed.bins.length, 2);
  assert.deepStrictEqual(
    mixed.binContainers.map(c => c.name).sort(), ["L", "S"]);

  const single = solveExact(containers[0],
    [{ ...item(4, 4, 4), quantity: 2 }],
    { stability: true, timeLimitMs: 10000 });
  const asArray = solveExact([containers[0]],
    [{ ...item(4, 4, 4), quantity: 2 }],
    { stability: true, timeLimitMs: 10000 });
  assert.strictEqual(single.bins.length, asArray.bins.length);
  assert.strictEqual(single.proved, asArray.proved);
  assert.strictEqual(single.totalVolume, asArray.totalVolume);
});

check("unlimited time limit and interim progress bins", () => {
  const seen = [];
  const r = solveExact({ width: 5, depth: 5, height: 1 },
    [{ ...item(3, 2, 1), quantity: 4 }],
    { stability: true, timeLimitMs: Infinity,
      onProgress: info => { if (info.bins) seen.push(info); } });
  assert.strictEqual(r.proved, true);
  assert(seen.length > 0);
  assert.strictEqual(seen[seen.length - 1].bins.flat().length, 4);
});

check("settings utils: csv, unit, url, presets", () => {
  const parsed = SettingsUtils.parseCsvItems(
    "名前,幅,奥行き,高さ,個数,回転\nA,10,20,30,2,可\n100,200,300\nB,1,2,x");
  assert.strictEqual(parsed.items.length, 2);
  assert.strictEqual(parsed.items[0].quantity, 2);
  assert.deepStrictEqual(parsed.errors, [4]);
  assert.strictEqual(SettingsUtils.toMmText("12.34", "cm"), "123.4");
  assert.strictEqual(SettingsUtils.fromMmText("123.4", "cm"), "12.34");
  assert.strictEqual(SettingsUtils.toMm(12.5, "cm"), 125);
  const settings = {
    containers: [{ name: "箱", width: 400, depth: 400, height: 400 }],
    timeLimitSec: 0, unit: "cm", items: []
  };
  assert.deepStrictEqual(
    SettingsUtils.decodeSettings(SettingsUtils.encodeSettings(settings)),
    settings);
  assert.strictEqual(SettingsUtils.normalizePresets(null).length, 5);
  assert.strictEqual(SettingsUtils.normalizePresets(
    [{ name: "X", width: 1, depth: 2, height: 3 }])[0].name, "X");
});

async function checkAsync(name, fn) {
  await fn();
  passed++;
  console.log("ok -", name);
}

(async () => {
  await checkAsync("split tasks partition the search tree", async () => {
    const cases = [
      { container: { width: 5, depth: 5, height: 1 },
        items: [{ ...item(3, 2, 1), quantity: 4 }], stability: true, k: 1 },
      { container: { width: 4, depth: 4, height: 4 },
        items: [{ ...item(3, 3, 3), quantity: 2 }], stability: false, k: 1 },
      { container: { width: 6, depth: 5, height: 4 },
        items: [item(3, 2, 2), item(4, 3, 1), item(2, 2, 2), item(5, 2, 1)],
        stability: true, k: 1 }
    ];
    for (const c of cases) {
      const split = splitTasks(c.container, c.items,
        { stability: c.stability, targetTasks: 64, timeLimitMs: 10000 });
      assert.strictEqual(split.status, "tasks");
      assert(split.tasks.length > 0);
      let feasible = 0;
      for (const task of split.tasks) {
        const r = solveSubtree(c.container, c.items, {
          stability: c.stability, k: c.k, ...task, timeLimitMs: 10000
        });
        assert(r.status === "feasible" || r.status === "infeasible",
          "subtree must decide small cases");
        if (r.status === "feasible") feasible++;
      }
      const exact = solveExact(c.container, c.items,
        { stability: c.stability, timeLimitMs: 10000 });
      assert.strictEqual(feasible > 0, exact.lowerBound <= c.k,
        "partition must agree with single-thread result");
    }
  });

  await checkAsync("parallel solve via worker_threads", async () => {
    const path = require("node:path");
    const { Worker } = require("node:worker_threads");
    const { startParallelSolve } = require("../exact-parallel.js");
    const spawnWorker = () => {
      const w = new Worker(path.join(__dirname, "..", "exact-worker.js"));
      const adapter = {
        postMessage: m => w.postMessage(m),
        terminate: () => w.terminate()
      };
      Object.defineProperty(adapter, "onmessage", {
        set(fn) { w.on("message", data => fn({ data })); }
      });
      Object.defineProperty(adapter, "onerror", {
        set(fn) { w.on("error", fn); }
      });
      return adapter;
    };
    const cases = [
      { container: { width: 5, depth: 5, height: 1 },
        items: [{ ...item(3, 2, 1), quantity: 4 }], stability: true,
        expected: 1 },
      { container: { width: 4, depth: 4, height: 4 },
        items: [{ ...item(3, 3, 3), quantity: 2 }], stability: false,
        expected: 2 },
      { container: [
          { name: "S", width: 4, depth: 4, height: 4 },
          { name: "L", width: 8, depth: 4, height: 4 }],
        items: [{ ...item(4, 4, 4), quantity: 2 }], stability: true,
        expected: 1 }
    ];
    for (const c of cases) {
      const handle = startParallelSolve({
        spawnWorker, workerCount: 4,
        container: c.container, items: c.items,
        stability: c.stability, timeLimitMs: 20000
      });
      const r = await handle.promise;
      assert.strictEqual(r.proved, true);
      assert.strictEqual(r.bins.length, c.expected);
      assert.strictEqual(r.lowerBound, c.expected);
      assert.strictEqual(r.upperBound, c.expected);
    }
    const handle = startParallelSolve({
      spawnWorker, workerCount: 2,
      container: { width: 400, depth: 400, height: 400 },
      items: [{ ...item(200, 150, 100), quantity: 2 },
              { ...item(169, 122, 161), quantity: 2 },
              { ...item(139, 140, 133), quantity: 5 },
              item(171, 144, 155), item(120, 124, 109), item(172, 132, 102),
              item(146, 127, 175), item(200, 170, 153), item(187, 153, 119),
              item(170, 127, 104), item(186, 153, 183), item(185, 117, 162),
              item(119, 167, 179)],
      stability: false, timeLimitMs: 30000
    });
    setTimeout(() => handle.cancel(), 300);
    const cancelled = await handle.promise;
    assert.strictEqual(cancelled.cancelled, true);
  });

  console.log(`\nAll ${passed} tests passed.`);
})().catch(error => {
  console.error(error);
  process.exit(1);
});
