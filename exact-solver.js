// 寸法は十進表記のまま整数化し、丸めた場合は proved を true にしない。
(function (global) {
  "use strict";

  function gcdBig(a, b) {
    a = a < 0n ? -a : a; b = b < 0n ? -b : b;
    while (b) { const t = a % b; a = b; b = t; }
    return a;
  }

  function volumeBig(dims) {
    return BigInt(dims[0]) * BigInt(dims[1]) * BigInt(dims[2]);
  }
  function compareBigDesc(a, b) { return a > b ? -1 : a < b ? 1 : 0; }

  function uniqueOrientations(dims, allowRotation) {
    const [a, b, c] = dims;
    const raw = allowRotation === false
      ? [[a, b, c]]
      : [[a, b, c], [a, c, b], [b, a, c], [b, c, a], [c, a, b], [c, b, a]];
    const seen = new Set();
    return raw.filter(([w, d, h]) => {
      const key = w + "x" + d + "x" + h;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function overlaps(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x &&
      a.y < b.y + b.d && a.y + a.d > b.y &&
      a.z < b.z + b.h && a.z + a.h > b.z;
  }

  // 同一上面の支持矩形は互いに素なので、支持面積は単純な和でよい。
  function isSupported(bin, cand) {
    if (cand.z === 0) return true;
    const x2 = cand.x + cand.w, y2 = cand.y + cand.d;
    if (cand.w > 67108864 || cand.d > 67108864) {
      let area = 0n;
      for (const box of bin) {
        if (box.z + box.h !== cand.z) continue;
        const ix = Math.min(x2, box.x + box.w) - Math.max(cand.x, box.x);
        if (ix <= 0) continue;
        const iy = Math.min(y2, box.y + box.d) - Math.max(cand.y, box.y);
        if (iy <= 0) continue;
        area += BigInt(ix) * BigInt(iy);
      }
      return area === BigInt(cand.w) * BigInt(cand.d);
    }
    let area = 0;
    for (const box of bin) {
      if (box.z + box.h !== cand.z) continue;
      const ix = Math.min(x2, box.x + box.w) - Math.max(cand.x, box.x);
      if (ix <= 0) continue;
      const iy = Math.min(y2, box.y + box.d) - Math.max(cand.y, box.y);
      if (iy <= 0) continue;
      area += ix * iy;
      if (area >= cand.w * cand.d) return area === cand.w * cand.d;
    }
    return area === cand.w * cand.d;
  }

  function canPlace(bin, cand, cont, stability) {
    if (cand.x < 0 || cand.y < 0 || cand.z < 0 ||
      cand.x + cand.w > cont.W || cand.y + cand.d > cont.D ||
      cand.z + cand.h > cont.H) return false;
    for (const box of bin) if (overlaps(cand, box)) return false;
    if (stability && !isSupported(bin, cand)) return false;
    return true;
  }

  function validateBins(bins, binTypes, conts, stability) {
    const list = Array.isArray(conts) ? conts : [conts];
    for (let bi = 0; bi < bins.length; bi++) {
      const bin = bins[bi];
      const cont = list[binTypes ? binTypes[bi] : 0];
      for (let i = 0; i < bin.length; i++) {
        const c = bin[i];
        if (c.x < 0 || c.y < 0 || c.z < 0 ||
          c.x + c.w > cont.W || c.y + c.d > cont.D || c.z + c.h > cont.H) {
          return false;
        }
        for (let j = i + 1; j < bin.length; j++) {
          if (overlaps(c, bin[j])) return false;
        }
        if (stability && !isSupported(bin, c)) return false;
      }
    }
    return true;
  }

  const MAX_DECIMAL_PLACES = 12;
  const MAX_COORD = 2 ** 52;

  function parseDecimalDimension(value, what) {
    let text;
    if (typeof value === "number") {
      if (!Number.isFinite(value)) {
        throw new TypeError(`${what}は有限な正の数でなければなりません`);
      }
      text = String(value);
    } else if (typeof value === "string") {
      text = value.trim();
    } else {
      throw new TypeError(`${what}は有限な正の数でなければなりません`);
    }
    const m = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(text);
    if (!m || (m[2] === "" && !m[3])) {
      throw new TypeError(`${what}は有限な正の数でなければなりません`);
    }
    const frac = m[3] || "";
    let digits = BigInt((m[2] || "0") + frac);
    let exp10 = (m[4] ? parseInt(m[4], 10) : 0) - frac.length;
    if (m[1] === "-") digits = -digits;
    if (digits <= 0n) {
      throw new RangeError(`${what}は正の数でなければなりません`);
    }
    while (digits % 10n === 0n) { digits /= 10n; exp10++; }
    return { digits, exp10 };
  }

  function normalizeContainers(container) {
    const list = Array.isArray(container) ? container : [container];
    if (!list.length || list.some(c => !c || typeof c !== "object")) {
      throw new TypeError("容器の寸法が必要です");
    }
    return list;
  }

  function validateInputs(container, items, options) {
    normalizeContainers(container);
    if (!Array.isArray(items)) {
      throw new TypeError("アイテムは配列でなければなりません");
    }
    if (options.timeLimitMs !== undefined &&
      (typeof options.timeLimitMs !== "number" ||
       Number.isNaN(options.timeLimitMs) || options.timeLimitMs < 0)) {
      throw new RangeError("timeLimitMs は非負の数でなければなりません");
    }
  }

  function integerize(container, items) {
    const containers = normalizeContainers(container);
    const parsed = [];
    containers.forEach((c, i) => {
      parsed.push(
        parseDecimalDimension(c.width, `容器 ${i + 1} の幅`),
        parseDecimalDimension(c.depth, `容器 ${i + 1} の奥行き`),
        parseDecimalDimension(c.height, `容器 ${i + 1} の高さ`));
    });
    items.forEach((it, i) => {
      if (!it || typeof it !== "object") {
        throw new TypeError(`アイテム ${i + 1} の寸法が必要です`);
      }
      parsed.push(
        parseDecimalDimension(it.width, `アイテム ${i + 1} の幅`),
        parseDecimalDimension(it.depth, `アイテム ${i + 1} の奥行き`),
        parseDecimalDimension(it.height, `アイテム ${i + 1} の高さ`));
    });
    const needed = Math.max(0, ...parsed.map(p => -p.exp10));
    const rounded = needed > MAX_DECIMAL_PLACES;
    const scaleExp = Math.min(needed, MAX_DECIMAL_PLACES);
    const ints = parsed.map(({ digits, exp10 }) => {
      const shift = exp10 + scaleExp;
      if (shift >= 0) return digits * 10n ** BigInt(shift);
      const divisor = 10n ** BigInt(-shift);
      return (digits + divisor / 2n) / divisor;
    });
    if (ints.some(v => v <= 0n)) {
      throw new RangeError(
        "寸法が小さすぎて小数第12位まででは表現できません。" +
        "単位を変えて入力してください");
    }
    let g = 0n;
    for (const v of ints) g = gcdBig(g, v);
    if (g === 0n) g = 1n;
    const reduced = ints.map(v => v / g);
    const contCount = containers.length;
    const maxCont = Math.max(...reduced.slice(0, 3 * contCount).map(Number));
    if (reduced.some(v => v > BigInt(MAX_COORD)) ||
      items.length * maxCont > 2 ** 53) {
      throw new RangeError(
        "寸法の比が大きすぎて厳密な整数演算の範囲を超えます。" +
        "単位を変えるか、寸法の精度を下げて入力してください");
    }
    const nums = reduced.map(v => Number(v));
    const conts = containers.map((c, i) => {
      const dims = [nums[3 * i], nums[3 * i + 1], nums[3 * i + 2]];
      return {
        W: dims[0], D: dims[1], H: dims[2], dims,
        volume: volumeBig(dims),
        name: typeof c.name === "string" ? c.name : "",
        source: c, index: i
      };
    });
    const cont = {
      W: Math.max(...conts.map(c => c.W)),
      D: Math.max(...conts.map(c => c.D)),
      H: Math.max(...conts.map(c => c.H))
    };
    const base = 3 * contCount;
    const intItems = items.map((it, i) => ({
      index: i,
      dims: [nums[base + 3 * i], nums[base + 3 * i + 1], nums[base + 3 * i + 2]],
      allowRotation: it.allowRotation !== false,
      source: it
    }));
    const toOriginal = v => {
      const numerator = BigInt(v) * g;
      if (scaleExp === 0) return Number(numerator);
      const s = numerator.toString().padStart(scaleExp + 1, "0");
      const text = s.slice(0, -scaleExp) + "." + s.slice(-scaleExp);
      return Number(text);
    };
    return {
      cont, conts, intItems, rounded, toOriginal,
      unit: Number(g) / 10 ** scaleExp
    };
  }

  // 正規形の座標は部分和（安定性ありの x/y は符号付き部分和）。
  function candidateCoordinates(optionsList, limit, signed, deadline = Infinity) {
    const suffixMax = new Array(optionsList.length + 1).fill(0);
    for (let i = optionsList.length - 1; i >= 0; i--) {
      suffixMax[i] = suffixMax[i + 1] + Math.max(...optionsList[i]);
    }
    let current = new Set([0]);
    let checks = 0;
    for (let i = 0; i < optionsList.length; i++) {
      if (Date.now() >= deadline) return null;
      const next = new Set();
      const rest = suffixMax[i + 1];
      for (const s of current) {
        if ((++checks & 4095) === 0 && Date.now() >= deadline) return null;
        const cand = [s];
        for (const len of optionsList[i]) {
          cand.push(s + len);
          if (signed) cand.push(s - len);
        }
        for (const v of cand) {
          if (v - rest <= limit && v + rest >= 0) next.add(v);
        }
      }
      current = next;
    }
    return [...current].filter(v => v >= 0 && v <= limit).sort((a, b) => a - b);
  }

  function ceilDivBig(a, b) {
    return Number((a + b - 1n) / b);
  }

  function relaxationBound(sizes, cap) {
    if (!sizes.length) return 0;
    let total = 0n;
    let big = 0;
    let medium = 0;
    for (const s of sizes) {
      total += s;
      if (2n * s > cap) big++;
      else if (3n * s > cap) medium++;
    }
    const byVolume = ceilDivBig(total, cap);
    const byCount = big + Math.ceil(Math.max(0, medium - big) / 2);
    return Math.max(byVolume, byCount, 1);
  }

  function lowerBounds(conts, intItems) {
    const list = Array.isArray(conts) ? conts : [conts];
    const maxVol = list.reduce((m, c) =>
      c.volume > m ? c.volume : m, 0n);
    const volumes = intItems.map(it => volumeBig(it.dims));
    let lb = relaxationBound(volumes, maxVol);
    const axes = [0, 1, 2].map(axis => {
      const others = [0, 1, 2].filter(a => a !== axis);
      return {
        limit: Math.max(...list.map(c => c.dims[axis])),
        cap: list.reduce((m, c) => {
          const area = BigInt(c.dims[others[0]]) * BigInt(c.dims[others[1]]);
          return area > m ? area : m;
        }, 0n)
      };
    });
    for (const { limit, cap } of axes) {
      const areas = [];
      for (const it of intItems) {
        const sorted = [...it.dims].sort((a, b) => a - b);
        if (2 * sorted[0] > limit) {
          areas.push(BigInt(sorted[0]) * BigInt(sorted[1]));
        }
      }
      if (areas.length) lb = Math.max(lb, relaxationBound(areas, cap));
    }
    return lb;
  }

  function compositionsOf(conts, k, maxVolume = null) {
    const m = conts.length;
    const out = [];
    const current = [];
    const rec = (start, volume) => {
      if (out.length > 100000) return;
      if (current.length === k) {
        if (maxVolume === null || volume < maxVolume) {
          out.push({ types: [...current], volume });
        }
        return;
      }
      for (let i = start; i < m; i++) {
        const v = volume + conts[i].volume;
        if (maxVolume !== null && current.length + 1 === k && v >= maxVolume) {
          continue;
        }
        current.push(i);
        rec(i, v);
        current.pop();
      }
    };
    rec(0, 0n);
    out.sort((a, b) => a.volume < b.volume ? -1 : a.volume > b.volume ? 1 : 0);
    return out;
  }

  function heuristicPack(conts, intItems, stability, deadline = Infinity) {
    const list = Array.isArray(conts) ? conts : [conts];
    const orders = [
      (a, b) => compareBigDesc(volumeBig(a.dims), volumeBig(b.dims)),
      (a, b) => Math.max(...b.dims) - Math.max(...a.dims),
      (a, b) => b.dims[2] - a.dims[2],
      (a, b) => compareBigDesc(
        BigInt(a.dims[0]) * BigInt(a.dims[1]),
        BigInt(b.dims[0]) * BigInt(b.dims[1]))
    ];
    const prefs = list.length > 1 ? [1, -1] : [1];
    let best = null;
    let checks = 0;
    const expired = () => (++checks & 255) === 0 && Date.now() >= deadline;
    const better = cand => {
      if (!best) return true;
      if (cand.bins.length !== best.bins.length) {
        return cand.bins.length < best.bins.length;
      }
      return cand.volume < best.volume;
    };
    for (const order of orders) {
      for (const pref of prefs) {
        if (Date.now() >= deadline) return best;
        const contOrder = list.map((c, i) => i).sort((a, b) =>
          pref * (list[a].volume < list[b].volume ? -1 :
            list[a].volume > list[b].volume ? 1 : 0));
        const sorted = [...intItems].sort(order);
        const bins = [];
        const binTypes = [];
        let ok = true;
        for (const it of sorted) {
          if (Date.now() >= deadline) return best;
          let bestPlacement = null;
          for (let bi = 0; bi < bins.length; bi++) {
            const bin = bins[bi];
            const cont = list[binTypes[bi]];
            const positions = [{ x: 0, y: 0, z: 0 }];
            for (const box of bin) {
              positions.push(
                { x: box.x + box.w, y: box.y, z: box.z },
                { x: box.x, y: box.y + box.d, z: box.z },
                { x: box.x, y: box.y, z: box.z + box.h },
                { x: box.x + box.w, y: box.y + box.d, z: box.z },
                { x: box.x + box.w, y: box.y, z: box.z + box.h },
                { x: box.x, y: box.y + box.d, z: box.z + box.h },
                { x: box.x + box.w, y: box.y + box.d, z: box.z + box.h },
                { x: cont.W, y: box.y, z: box.z },
                { x: box.x, y: cont.D, z: box.z });
            }
            for (const [w, d, h] of uniqueOrientations(it.dims, it.allowRotation)) {
              for (const p of positions) {
                if (expired()) return best;
                const cand = {
                  index: it.index,
                  x: Math.min(p.x, cont.W - w), y: Math.min(p.y, cont.D - d),
                  z: p.z, w, d, h
                };
                if (cand.x < 0 || cand.y < 0) continue;
                if (!canPlace(bin, cand, cont, stability)) continue;
                const score = [bi, cand.z, cand.y, cand.x];
                if (!bestPlacement ||
                    compareScore(score, bestPlacement.score) < 0) {
                  bestPlacement = { bi, cand, score };
                }
              }
            }
          }
          if (bestPlacement) {
            bins[bestPlacement.bi].push(bestPlacement.cand);
          } else {
            let placed = false;
            for (const ci of contOrder) {
              const cont = list[ci];
              for (const [w, d, h] of
                   uniqueOrientations(it.dims, it.allowRotation)) {
                const cand = { index: it.index, x: 0, y: 0, z: 0, w, d, h };
                if (canPlace([], cand, cont, stability)) {
                  bins.push([cand]);
                  binTypes.push(ci);
                  placed = true;
                  break;
                }
              }
              if (placed) break;
            }
            if (!placed) { ok = false; break; }
          }
        }
        if (ok) {
          const cand = {
            bins, binTypes,
            volume: binTypes.reduce((sum, ci) => sum + list[ci].volume, 0n)
          };
          if (better(cand)) best = cand;
        }
      }
    }
    return best;
  }

  function compareScore(a, b) {
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return a[i] - b[i];
    }
    return 0;
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function buildCellIndex(cont, bin) {
    const xsSet = new Set([0, cont.W]);
    const ysSet = new Set([0, cont.D]);
    for (const b of bin) {
      xsSet.add(b.x); xsSet.add(b.x + b.w);
      ysSet.add(b.y); ysSet.add(b.y + b.d);
    }
    const xs = [...xsSet].sort((a, b) => a - b);
    const ys = [...ysSet].sort((a, b) => a - b);
    return {
      bin: bin.slice(), xs, ys,
      nx: xs.length - 1, ny: ys.length - 1,
      supportCache: new Map(),
      occCache: new Map(),
      alignCache: new Map(),
      rangeCacheX: new Map(),
      rangeCacheY: new Map()
    };
  }
  function cellRangeOf(coords, lo, hi) {
    let l = 0, r = coords.length - 1;
    while (l < r) {
      const m = (l + r) >> 1;
      if (coords[m + 1] > lo) r = m; else l = m + 1;
    }
    const i0 = l;
    l = 0; r = coords.length - 1;
    while (l < r) {
      const m = (l + r + 1) >> 1;
      if (coords[m] < hi) l = m; else r = m - 1;
    }
    return [i0, l];
  }
  function prefixFromFlags(index, flags) {
    const { nx, ny } = index;
    const prefix = new Int32Array((nx + 1) * (ny + 1));
    for (let i = 0; i < nx; i++) {
      let rowSum = 0;
      for (let j = 0; j < ny; j++) {
        rowSum += flags[i * ny + j];
        prefix[(i + 1) * (ny + 1) + (j + 1)] =
          prefix[i * (ny + 1) + (j + 1)] + rowSum;
      }
    }
    return prefix;
  }
  function markRectCells(index, flags, box) {
    const [i0, i1] = cellRangeOf(index.xs, box.x, box.x + box.w);
    const [j0, j1] = cellRangeOf(index.ys, box.y, box.y + box.d);
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) flags[i * index.ny + j] = 1;
    }
  }
  function supportPrefixOf(index, z) {
    let prefix = index.supportCache.get(z);
    if (prefix) return prefix;
    const flags = new Uint8Array(index.nx * index.ny).fill(1);
    const supported = new Uint8Array(index.nx * index.ny);
    for (const b of index.bin) {
      if (b.z + b.h === z) markRectCells(index, supported, b);
    }
    for (let i = 0; i < flags.length; i++) flags[i] = supported[i] ? 0 : 1;
    prefix = prefixFromFlags(index, flags);
    if (index.supportCache.size >= 16) index.supportCache.clear();
    index.supportCache.set(z, prefix);
    return prefix;
  }
  function occPrefixOf(index, z, h) {
    const key = z + "," + h;
    let prefix = index.occCache.get(key);
    if (prefix) return prefix;
    const flags = new Uint8Array(index.nx * index.ny);
    for (const b of index.bin) {
      if (b.z < z + h && z < b.z + b.h) markRectCells(index, flags, b);
    }
    prefix = prefixFromFlags(index, flags);
    if (index.occCache.size >= 32) index.occCache.clear();
    index.occCache.set(key, prefix);
    return prefix;
  }
  function rectSumZero(prefix, stride, i0, i1, j0, j1) {
    return prefix[(i1 + 1) * stride + (j1 + 1)] -
      prefix[i0 * stride + (j1 + 1)] -
      prefix[(i1 + 1) * stride + j0] +
      prefix[i0 * stride + j0] === 0;
  }

  function contactScore(cont, bin, c) {
    let s = 0;
    if (c.x === 0) s += c.d * c.h;
    if (c.x + c.w === cont.W) s += c.d * c.h;
    if (c.y === 0) s += c.w * c.h;
    if (c.y + c.d === cont.D) s += c.w * c.h;
    if (c.z === 0) s += c.w * c.d;
    if (c.z + c.h === cont.H) s += c.w * c.d;
    const x2 = c.x + c.w, y2 = c.y + c.d, z2 = c.z + c.h;
    for (const b of bin) {
      const ox = Math.min(x2, b.x + b.w) - Math.max(c.x, b.x);
      const oy = Math.min(y2, b.y + b.d) - Math.max(c.y, b.y);
      const oz = Math.min(z2, b.z + b.h) - Math.max(c.z, b.z);
      if (ox > 0 && oy > 0 && (z2 === b.z || b.z + b.h === c.z)) s += ox * oy;
      if (oy > 0 && oz > 0 && (x2 === b.x || b.x + b.w === c.x)) s += oy * oz;
      if (ox > 0 && oz > 0 && (y2 === b.y || b.y + b.d === c.y)) s += ox * oz;
    }
    return s;
  }

  function randomizedHeuristic(targetConts, intItems, stability, deadline, seedOffset = 0) {
    const n = intItems.length;
    const targetBins = targetConts.length;
    if (n === 0) return { bins: [], binTypes: [], volume: 0n };
    if (targetBins <= 0 || n > 60) return null;
    const orientations = intItems.map(it =>
      uniqueOrientations(it.dims, it.allowRotation)
        .filter(([w, d, h]) => targetConts.some(cont =>
          w <= cont.W && d <= cont.D && h <= cont.H)));
    if (orientations.some(o => !o.length)) return null;
    let seed = 0;
    for (const cont of targetConts) {
      seed ^= (cont.W * 1000003) ^ (cont.D * 1000033) ^ (cont.H * 1000037);
      seed = Math.imul(seed, 2654435761);
    }
    for (const it of intItems) {
      seed = Math.imul(seed ^ it.dims[0], 2654435761);
      seed = Math.imul(seed ^ it.dims[1], 2654435761);
      seed = Math.imul(seed ^ it.dims[2], 2654435761);
    }
    const rng = mulberry32(seed ^ (targetBins * 40503) ^ (stability ? 0 : 12345) ^ Math.imul(seedOffset + 1, 0x9E3779B1));
    const volumes = intItems.map(it =>
      Math.log(Number(volumeBig(it.dims)) || 1));
    const maxDims = intItems.map(it => Math.log(Math.max(...it.dims)));
    const baseAreas = intItems.map(it => {
      const s = [...it.dims].sort((a, b) => b - a);
      return Math.log(s[0] * s[1]);
    });
    const MAX_RESTARTS = 100000;
    let checks = 0;

    for (let restart = 0; restart < MAX_RESTARTS; restart++) {
      if ((restart & 7) === 0 && Date.now() >= deadline) return null;
      const order = intItems.map((_, i) => i);
      const mode = restart % 8;
      if (mode === 7) {
        for (let i = order.length - 1; i > 0; i--) {
          const j = Math.floor(rng() * (i + 1));
          [order[i], order[j]] = [order[j], order[i]];
        }
      } else {
        const base = mode <= 4 ? volumes : mode === 5 ? maxDims : baseAreas;
        const noise = 0.3 + rng() * 2.5;
        const key = order.map(i => base[i] + (rng() - 0.5) * noise);
        order.sort((a, b) => key[b] - key[a]);
      }
      const scoreMode = restart % 6 === 5 ? 2 : restart % 6 === 4 ? 1 : 0;
      const topK = [8, 8, 4, 16, 8, 24][restart % 6];

      const bins = Array.from({ length: targetBins }, () => []);
      let ok = true;
      for (const ii of order) {
        if ((++checks & 15) === 0 && Date.now() >= deadline) return null;
        const it = intItems[ii];
        const candidates = [];
        for (let bi = 0; bi < targetBins; bi++) {
          const cont = targetConts[bi];
          const bin = bins[bi];
          if (!bin.length && bi > 0 && !bins[bi - 1].length &&
              targetConts[bi].index === targetConts[bi - 1].index) continue;
          const index = buildCellIndex(cont, bin);
          const stride = index.ny + 1;
          const zs = new Set([0]);
          const supportArea = new Map();
          for (const b of bin) {
            const top = b.z + b.h;
            zs.add(top);
            supportArea.set(top, (supportArea.get(top) || 0) + b.w * b.d);
          }
          for (const [w, d, h] of orientations[ii]) {
            const xsSet = new Set([0, cont.W - w]);
            const ysSet = new Set([0, cont.D - d]);
            for (const b of bin) {
              xsSet.add(b.x + b.w); xsSet.add(b.x - w);
              xsSet.add(b.x); xsSet.add(b.x + b.w - w);
              ysSet.add(b.y + b.d); ysSet.add(b.y - d);
              ysSet.add(b.y); ysSet.add(b.y + b.d - d);
            }
            const xs = [...xsSet].filter(x => x >= 0 && x + w <= cont.W);
            const ys = [...ysSet].filter(y => y >= 0 && y + d <= cont.D);
            if (!xs.length || !ys.length) continue;
            const xRanges = xs.map(x => cellRangeOf(index.xs, x, x + w));
            const yRanges = ys.map(y => cellRangeOf(index.ys, y, y + d));
            for (const z of zs) {
              if (z + h > cont.H) continue;
              if (stability && z !== 0 &&
                  (supportArea.get(z) || 0) < w * d) continue;
              const occ = occPrefixOf(index, z, h);
              const support = stability && z !== 0
                ? supportPrefixOf(index, z) : null;
              for (let yi = 0; yi < ys.length; yi++) {
                const y = ys[yi];
                const [j0, j1] = yRanges[yi];
                for (let xi = 0; xi < xs.length; xi++) {
                  if ((++checks & 4095) === 0 && Date.now() >= deadline) {
                    return null;
                  }
                  const x = xs[xi];
                  const [i0, i1] = xRanges[xi];
                  if (!rectSumZero(occ, stride, i0, i1, j0, j1)) continue;
                  if (support &&
                      !rectSumZero(support, stride, i0, i1, j0, j1)) continue;
                  let wall = 0;
                  if (x === 0 || x + w === cont.W) wall += d * h;
                  if (y === 0 || y + d === cont.D) wall += w * h;
                  if (z === 0 || z + h === cont.H) wall += w * d;
                  candidates.push({
                    bi, score: wall,
                    cand: { index: it.index, x, y, z, w, d, h }
                  });
                  if (candidates.length >= 4096) {
                    candidates.sort((a, b) => b.score - a.score);
                    candidates.length = 1024;
                  }
                }
              }
            }
          }
        }
        if (!candidates.length) { ok = false; break; }
        if (scoreMode === 2) {
          candidates.sort((a, b) =>
            a.cand.z - b.cand.z || a.cand.y - b.cand.y ||
            a.cand.x - b.cand.x || a.bi - b.bi);
        } else {
          candidates.sort((a, b) => b.score - a.score);
          const scored = candidates.slice(0, 256);
          for (const entry of scored) {
            const c = entry.cand;
            entry.score = contactScore(targetConts[entry.bi], bins[entry.bi], c) -
              (scoreMode === 1
                ? 0.02 * (c.z * (targetConts[entry.bi].W + targetConts[entry.bi].D) + c.y + c.x) : 0);
          }
          scored.sort((a, b) => b.score - a.score);
          candidates.length = 0;
          candidates.push(...scored);
        }
        const top = Math.min(candidates.length, topK);
        const pick = candidates[Math.floor(Math.pow(rng(), 2) * top)];
        bins[pick.bi].push(pick.cand);
      }
      if (ok) {
        const kept = bins.map((b, i) => i).filter(i => bins[i].length);
        return {
          bins: kept.map(i => bins[i]),
          binTypes: kept.map(i => targetConts[i].index),
          volume: kept.reduce((sum, i) => sum + targetConts[i].volume, 0n)
        };
      }
    }
    return null;
  }

  function decideCandidates(conts, slotTypes, types, candX, candY, candZ, stability, deadline, stats, onProgress, opts = {}) {
    const k = slotTypes.length;
    const capacity = slotTypes.reduce((sum, ci) => sum + conts[ci].volume, 0n);
    const slotRemaining = new Map();
    for (const ci of slotTypes) {
      slotRemaining.set(ci, (slotRemaining.get(ci) || 0) + 1);
    }
    const remaining = types.map(t => t.count);
    let remainingCount = remaining.reduce((s, c) => s + c, 0);
    let remainingVolume = types.reduce(
      (s, t) => s + BigInt(t.count) * t.volume, 0n);
    const bins = [];
    const binTypes = [];
    const binKeys = [];
    const binIndexByKey = new Map();
    let usedVolume = 0n;
    let initialLex = [0, 0, 0];
    for (const p of opts.prefix || []) {
      while (bins.length <= p.b) {
        bins.push([]); binTypes.push(p.c ?? slotTypes[bins.length - 1]);
        binKeys.push((p.c ?? slotTypes[bins.length - 1]) + ":");
        slotRemaining.set(binTypes[bins.length - 1],
          slotRemaining.get(binTypes[bins.length - 1]) - 1);
      }
      bins[p.b].push({ typeIndex: p.t, x: p.x, y: p.y, z: p.z, w: p.w, d: p.d, h: p.h });
      binKeys[p.b] += p.z + "," + p.y + "," + p.x + "," + p.w + "," + p.d + "," + p.h + "|";
      usedVolume += types[p.t].volume;
      remaining[p.t]--; remainingCount--; remainingVolume -= types[p.t].volume;
      initialLex = [p.z, p.y, p.x];
    }
    const filter = opts.filter || null;
    const memo = new Map();
    let timedOut = false;
    let lastProgress = 0;
    const candXSet = new Set(candX);
    const candYSet = new Set(candY);
    const candXIndex = new Map(candX.map((x, i) => [x, i]));
    const candYIndex = new Map(candY.map((y, i) => [y, i]));

    function lexCmp(a, b) {
      return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
    }
    function stateKey() {
      return remaining.join(",") + "#" +
        (binKeys.length <= 1 ? (binKeys[0] || "") : [...binKeys].sort().join(";"));
    }

    function rangesFor(index, coords, cands, size, cache) {
      let ranges = cache.get(size);
      if (ranges) return ranges;
      const lo = new Int32Array(cands.length);
      const hi = new Int32Array(cands.length);
      for (let i = 0; i < cands.length; i++) {
        const [a, b] = cellRangeOf(coords, cands[i], cands[i] + size);
        lo[i] = a; hi[i] = b;
      }
      ranges = { lo, hi, classesByLimit: new Map() };
      cache.set(size, ranges);
      return ranges;
    }
    function* placementsFor(type, bi, lastLex, newContIdx) {
      const isNew = bi >= bins.length;
      const cont = conts[isNew ? newContIdx : binTypes[bi]];
      const bin = isNew ? [] : bins[bi];
      let index;
      if (isNew) {
        index = buildCellIndex(cont, bin);
      } else {
        index = binIndexByKey.get(binKeys[bi]);
        if (index) {
          binIndexByKey.delete(binKeys[bi]);
          binIndexByKey.set(binKeys[bi], index);
        } else {
          index = buildCellIndex(cont, bin);
          binIndexByKey.set(binKeys[bi], index);
          if (binIndexByKey.size > 24) {
            binIndexByKey.delete(binIndexByKey.keys().next().value);
          }
        }
      }
      let checks = 0;

      let zs;
      if (isNew) {
        zs = [0];
      } else {
        const tops = new Set([0]);
        for (const b of bin) tops.add(b.z + b.h);
        zs = [...tops].sort((a, b) => a - b);
      }
      zs = zs.filter(z => z >= lastLex[0]);

      const stride = index.ny + 1;
      const aligned = [];
      for (const [w, d, h] of type.orientations) {
        const alignKey = w + "," + d;
        let align = index.alignCache.get(alignKey);
        if (!align) {
          const xsSet = new Set([0, cont.W - w]);
          const ysSet = new Set([0, cont.D - d]);
          for (const b of bin) {
            xsSet.add(b.x + b.w); xsSet.add(b.x - w);
            xsSet.add(b.x); xsSet.add(b.x + b.w - w);
            ysSet.add(b.y + b.d); ysSet.add(b.y - d);
            ysSet.add(b.y); ysSet.add(b.y + b.d - d);
          }
          align = {
            xs: [...xsSet].filter(x =>
              x >= 0 && x + w <= cont.W && candXSet.has(x)),
            ys: [...ysSet].filter(y =>
              y >= 0 && y + d <= cont.D && candYSet.has(y))
          };
          if (index.alignCache.size >= 64) index.alignCache.clear();
          index.alignCache.set(alignKey, align);
        }
        const { xs, ys } = align;
        if (!xs.length || !ys.length) continue;
        const xRanges = rangesFor(index, index.xs, candX, w, index.rangeCacheX);
        const yRanges = rangesFor(index, index.ys, candY, d, index.rangeCacheY);
        for (const z of zs) {
          if (z + h > cont.H) continue;
          const occ = occPrefixOf(index, z, h);
          const support = stability && z !== 0 ? supportPrefixOf(index, z) : null;
          for (const y of ys) {
            if (z === lastLex[0] && y < lastLex[1]) continue;
            const yi = candYIndex.get(y);
            const j0 = yRanges.lo[yi], j1 = yRanges.hi[yi];
            for (const x of xs) {
              if ((++checks & 2047) === 0 && Date.now() >= deadline) {
                timedOut = true; return;
              }
              if (z === lastLex[0] && y === lastLex[1] && x < lastLex[2]) {
                continue;
              }
              const xi = candXIndex.get(x);
              const i0 = xRanges.lo[xi], i1 = xRanges.hi[xi];
              if (occ[(i1 + 1) * stride + (j1 + 1)] -
                  occ[i0 * stride + (j1 + 1)] -
                  occ[(i1 + 1) * stride + j0] +
                  occ[i0 * stride + j0] !== 0) continue;
              if (support &&
                  support[(i1 + 1) * stride + (j1 + 1)] -
                  support[i0 * stride + (j1 + 1)] -
                  support[(i1 + 1) * stride + j0] +
                  support[i0 * stride + j0] !== 0) continue;
              aligned.push({ typeIndex: type.typeIndex, x, y, z, w, d, h });
            }
          }
        }
      }
      aligned.sort((a, b) => a.z - b.z || a.y - b.y || a.x - b.x ||
        a.w - b.w || a.d - b.d || a.h - b.h);
      for (const cand of aligned) yield cand;
      if (timedOut) return;

      const alignXFlagsByW = new Map();
      const alignYFlagsByD = new Map();
      for (const [w, d] of type.orientations) {
        if (!alignXFlagsByW.has(w)) {
          const flags = new Uint8Array(candX.length);
          const mark = x => {
            const i = candXIndex.get(x);
            if (i !== undefined) flags[i] = 1;
          };
          mark(0); mark(cont.W - w);
          for (const b of bin) {
            mark(b.x + b.w); mark(b.x - w);
            mark(b.x); mark(b.x + b.w - w);
          }
          alignXFlagsByW.set(w, flags);
        }
        if (!alignYFlagsByD.has(d)) {
          const flags = new Uint8Array(candY.length);
          const mark = y => {
            const i = candYIndex.get(y);
            if (i !== undefined) flags[i] = 1;
          };
          mark(0); mark(cont.D - d);
          for (const b of bin) {
            mark(b.y + b.d); mark(b.y - d);
            mark(b.y); mark(b.y + b.d - d);
          }
          alignYFlagsByD.set(d, flags);
        }
      }
      const classesOf = (ranges, limit) => {
        let classes = ranges.classesByLimit.get(limit);
        if (classes) return classes;
        classes = [];
        for (let i = 0; i <= limit; i++) {
          const last = classes[classes.length - 1];
          if (last && last.lo === ranges.lo[i] && last.hi === ranges.hi[i]) {
            last.indices.push(i);
          } else {
            classes.push({ lo: ranges.lo[i], hi: ranges.hi[i], indices: [i] });
          }
        }
        if (ranges.classesByLimit.size >= 16) ranges.classesByLimit.clear();
        ranges.classesByLimit.set(limit, classes);
        return classes;
      };
      for (const z of zs) {
        const orients = type.orientations.filter(([, , h]) => z + h <= cont.H);
        if (!orients.length) continue;
        const support = stability && z !== 0 ? supportPrefixOf(index, z) : null;
        for (const [w, d, h] of orients) {
          let xLimit = candX.length - 1;
          while (xLimit >= 0 && candX[xLimit] + w > cont.W) xLimit--;
          let yLimit = candY.length - 1;
          while (yLimit >= 0 && candY[yLimit] + d > cont.D) yLimit--;
          if (xLimit < 0 || yLimit < 0) continue;
          const xRanges = rangesFor(index, index.xs, candX, w, index.rangeCacheX);
          const yRanges = rangesFor(index, index.ys, candY, d, index.rangeCacheY);
          const xClasses = classesOf(xRanges, xLimit);
          const yClasses = classesOf(yRanges, yLimit);
          const occ = occPrefixOf(index, z, h);
          const alignX = alignXFlagsByW.get(w);
          const alignY = alignYFlagsByD.get(d);
          for (const yc of yClasses) {
            for (const xc of xClasses) {
              if ((++checks & 1023) === 0 && Date.now() >= deadline) {
                timedOut = true; return;
              }
              if (!rectSumZero(occ, stride, xc.lo, xc.hi, yc.lo, yc.hi)) {
                continue;
              }
              if (support &&
                  !rectSumZero(support, stride, xc.lo, xc.hi, yc.lo, yc.hi)) {
                continue;
              }
              for (const yi of yc.indices) {
                const y = candY[yi];
                if (z === lastLex[0] && y < lastLex[1]) continue;
                for (const xi of xc.indices) {
                  if (alignX[xi] && alignY[yi]) continue;
                  const x = candX[xi];
                  if (z === lastLex[0] && y === lastLex[1] &&
                      x < lastLex[2]) continue;
                  yield {
                    typeIndex: type.typeIndex, x, y, z, w, d, h
                  };
                }
              }
            }
          }
        }
      }
    }

    function search(lastLex, depth = 0) {
      stats.nodes++;
      if ((stats.nodes & 63) === 0) {
        const now = Date.now();
        if (now >= deadline) { timedOut = true; return false; }
        if (onProgress && now - lastProgress >= 200) {
          lastProgress = now;
          onProgress(stats.nodes);
        }
      }
      if (remainingCount === 0) return true;

      if (remainingVolume > capacity - usedVolume) return false;

      const key = stateKey();
      const failedLex = memo.get(key);
      if (failedLex && lexCmp(failedLex, lastLex) <= 0) return false;

      for (let ti = 0; ti < types.length; ti++) {
        if (remaining[ti] === 0) continue;
        if (depth === 0 && filter && ti !== filter.t) continue;
        const type = types[ti];

        const binOptions = [];
        const seenBinKeys = new Set();
        for (let bi = 0; bi < bins.length; bi++) {
          if (seenBinKeys.has(binKeys[bi])) continue;
          seenBinKeys.add(binKeys[bi]);
          binOptions.push({ bi, ci: binTypes[bi] });
        }
        if (bins.length < k) {
          for (const [ci, count] of slotRemaining) {
            if (count > 0) binOptions.push({ bi: bins.length, ci });
          }
        }

        for (const { bi, ci } of binOptions) {
          if (depth === 0 && filter &&
              (bi !== filter.b || ci !== filter.c)) continue;
          for (const cand of placementsFor(type, bi, lastLex, ci)) {
            if (depth === 0 && filter &&
                (cand.w !== filter.w || cand.d !== filter.d ||
                 cand.h !== filter.h || cand.x < filter.xMin ||
                 cand.x > filter.xMax || cand.y < filter.yMin ||
                 cand.y > filter.yMax)) continue;
            const isNew = bi === bins.length;
            if (isNew) {
              bins.push([]); binTypes.push(ci); binKeys.push(ci + ":");
              slotRemaining.set(ci, slotRemaining.get(ci) - 1);
            }
            bins[bi].push(cand);
            const prevKeyLength = binKeys[bi].length;
            binKeys[bi] += cand.z + "," + cand.y + "," + cand.x + "," +
              cand.w + "," + cand.d + "," + cand.h + "|";
            usedVolume += type.volume;
            remaining[ti]--; remainingCount--; remainingVolume -= type.volume;

            if (search([cand.z, cand.y, cand.x], depth + 1)) return true;

            remaining[ti]++; remainingCount++; remainingVolume += type.volume;
            usedVolume -= type.volume;
            bins[bi].pop();
            binKeys[bi] = binKeys[bi].slice(0, prevKeyLength);
            if (isNew) {
              bins.pop(); binTypes.pop(); binKeys.pop();
              slotRemaining.set(ci, slotRemaining.get(ci) + 1);
            }
            if (timedOut) return false;
          }
          if (timedOut) return false;
        }
      }
      if ((!failedLex && memo.size < 50000) ||
          (failedLex && lexCmp(lastLex, failedLex) < 0)) {
        memo.set(key, lastLex);
      }
      return false;
    }

    const feasible = search(initialLex);
    if (timedOut) return { status: "timeout", nodes: stats.nodes };
    if (!feasible) return { status: "infeasible", nodes: stats.nodes };
    const counters = types.map(() => 0);
    const resultBins = bins.map(bin => bin.map(box => {
      const type = types[box.typeIndex];
      const index = type.indices[counters[box.typeIndex]++];
      return { index, x: box.x, y: box.y, z: box.z, w: box.w, d: box.d, h: box.h };
    }));
    return {
      status: "feasible", bins: resultBins,
      binTypes: [...binTypes], nodes: stats.nodes
    };
  }

  function decideSeparation(cont, intItems, k, deadline, stats, onProgress) {
    const items = [...intItems].sort((a, b) =>
      compareBigDesc(volumeBig(a.dims), volumeBig(b.dims)));
    const n = items.length;
    const orientations = items.map(it =>
      uniqueOrientations(it.dims, it.allowRotation)
        .filter(([w, d, h]) => w <= cont.W && d <= cont.D && h <= cont.H));
    const volumes = items.map(it => volumeBig(it.dims));
    const binVol = BigInt(cont.W) * BigInt(cont.D) * BigInt(cont.H);

    const binOf = new Array(n).fill(-1);
    const orientOf = new Array(n).fill(null);
    const binVolume = new Array(k).fill(0n);
    const binMembers = Array.from({ length: k }, () => []);
    const edges = Array.from({ length: k }, () => [[], [], []]);
    let timedOut = false;
    let lastProgress = 0;
    let checks = 0;
    let checkDeadline = true;
    const expired = () =>
      checkDeadline && (++checks & 1023) === 0 && Date.now() >= deadline;

    function solveAxis(members, axisEdges, sizeOf, limit) {
      const dist = new Map(members.map(i => [i, 0]));
      for (let iter = 0; iter <= members.length; iter++) {
        if (expired()) { timedOut = true; return null; }
        let updated = false;
        for (const [from, to, w] of axisEdges) {
          if (dist.get(to) < dist.get(from) + w) {
            if (iter === members.length) return null;
            dist.set(to, dist.get(from) + w);
            updated = true;
          }
        }
        if (!updated) break;
      }
      for (const i of members) {
        if (dist.get(i) + sizeOf(i) > limit) return null;
      }
      return dist;
    }

    function placeWithSeparations(idx, bi, orient, memberPos, next) {
      if (timedOut) return false;
      if (expired()) { timedOut = true; return false; }
      if (memberPos === binMembers[bi].length) return next();
      const other = binMembers[bi][memberPos];
      const oOrient = orientOf[other];
      const limits = [cont.W, cont.D, cont.H];
      const dirs = [];
      for (let axis = 0; axis < 3; axis++) {
        if (orient[axis] + oOrient[axis] <= limits[axis]) {
          dirs.push([axis, idx, other, orient[axis]]);
          dirs.push([axis, other, idx, oOrient[axis]]);
        }
      }
      for (const [axis, from, to, w] of dirs) {
        edges[bi][axis].push([from, to, w]);
        const dist = solveAxis([...binMembers[bi], idx], edges[bi][axis],
          i => (i === idx ? orient : orientOf[i])[axis], limits[axis]);
        let ok = false;
        if (dist) {
          ok = placeWithSeparations(idx, bi, orient, memberPos + 1, next);
        }
        if (ok) return true;
        edges[bi][axis].pop();
        if (timedOut) return false;
      }
      return false;
    }

    function search(idx) {
      stats.nodes++;
      if ((stats.nodes & 63) === 0) {
        const now = Date.now();
        if (now >= deadline) { timedOut = true; return false; }
        if (onProgress && now - lastProgress >= 200) {
          lastProgress = now;
          onProgress(stats.nodes);
        }
      }
      if (idx === n) return true;

      let triedEmpty = false;
      for (let bi = 0; bi < k; bi++) {
        if (binMembers[bi].length === 0) {
          if (triedEmpty) continue;
          triedEmpty = true;
        }
        if (binVolume[bi] + volumes[idx] > binVol) continue;
        for (const orient of orientations[idx]) {
          binOf[idx] = bi;
          orientOf[idx] = orient;
          binVolume[bi] += volumes[idx];
          const ok = placeWithSeparations(idx, bi, orient, 0, () => {
            binMembers[bi].push(idx);
            const res = search(idx + 1);
            if (!res) binMembers[bi].pop();
            return res;
          });
          if (ok) return true;
          binVolume[bi] -= volumes[idx];
          binOf[idx] = -1;
          orientOf[idx] = null;
          if (timedOut) return false;
        }
      }
      return false;
    }

    const feasible = search(0);
    if (timedOut) return { status: "timeout", nodes: stats.nodes };
    if (!feasible) return { status: "infeasible", nodes: stats.nodes };

    checkDeadline = false;
    const bins = Array.from({ length: k }, () => []);
    const limits = [cont.W, cont.D, cont.H];
    for (let bi = 0; bi < k; bi++) {
      const members = binMembers[bi];
      if (!members.length) continue;
      const coords = [null, null, null];
      for (let axis = 0; axis < 3; axis++) {
        coords[axis] = solveAxis(members, edges[bi][axis],
          i => orientOf[i][axis], limits[axis]);
      }
      for (const i of members) {
        bins[bi].push({
          index: items[i].index,
          x: coords[0].get(i), y: coords[1].get(i), z: coords[2].get(i),
          w: orientOf[i][0], d: orientOf[i][1], h: orientOf[i][2]
        });
      }
    }
    return {
      status: "feasible",
      bins: bins.filter(b => b.length),
      nodes: stats.nodes
    };
  }

  // quantity を個数展開する。不正な値は黙って無視せず例外にする。
  function expandQuantities(items) {
    let total = 0;
    for (let i = 0; i < items.length; i++) {
      const q = items[i] && items[i].quantity !== undefined
        ? items[i].quantity : 1;
      if (!Number.isInteger(q) || q <= 0) {
        throw new RangeError(
          `アイテム ${i + 1} の quantity は正の整数でなければなりません`);
      }
      total += q;
      if (total > 100000) {
        throw new RangeError("アイテム総数が多すぎます（上限 100000 個）");
      }
    }
    if (total === items.length) return items;
    const expanded = [];
    for (const it of items) {
      const q = it.quantity !== undefined ? it.quantity : 1;
      for (let i = 0; i < q; i++) expanded.push(it);
    }
    return expanded;
  }


  function buildTypes(conts, intItems) {
    const list = Array.isArray(conts) ? conts : [conts];
    const typeMap = new Map();
    for (const it of intItems) {
      const key = it.dims.join("x") + ":" + it.allowRotation;
      if (!typeMap.has(key)) {
        typeMap.set(key, {
          dims: it.dims,
          allowRotation: it.allowRotation,
          orientations: uniqueOrientations(it.dims, it.allowRotation)
            .filter(([w, d, h]) => list.some(c =>
              w <= c.W && d <= c.D && h <= c.H)),
          volume: volumeBig(it.dims),
          indices: [],
          count: 0
        });
      }
      const type = typeMap.get(key);
      type.indices.push(it.index);
      type.count++;
    }
    const types = [...typeMap.values()]
      .sort((a, b) => compareBigDesc(a.volume, b.volume));
    types.forEach((t, i) => { t.typeIndex = i; });
    return types;
  }

  function candidateSets(cont, intItems, stability, deadline) {
    const optionsFor = axis => intItems.map(it =>
      [...new Set(uniqueOrientations(it.dims, it.allowRotation)
        .map(o => o[axis]))]);
    const candX = candidateCoordinates(optionsFor(0), cont.W, stability, deadline);
    const candY = candX &&
      candidateCoordinates(optionsFor(1), cont.D, stability, deadline);
    const candZ = candY &&
      candidateCoordinates(optionsFor(2), cont.H, false, deadline);
    return candZ ? { candX, candY, candZ } : null;
  }

  function setupProblem(container, items, stability, deadline) {
    const expanded = expandQuantities(items);
    const { cont, conts, intItems, rounded, toOriginal } =
      integerize(container, expanded);
    const types = buildTypes(conts, intItems);
    const cands = candidateSets(cont, intItems, stability, deadline);
    return { expanded, cont, conts, intItems, rounded, toOriginal, types, cands };
  }

  function toOriginalBinsOf(setup, intBins) {
    return intBins.map(bin => bin.map(box => ({
      ...setup.expanded[box.index],
      x: setup.toOriginal(box.x), y: setup.toOriginal(box.y),
      z: setup.toOriginal(box.z), w: setup.toOriginal(box.w),
      d: setup.toOriginal(box.d), h: setup.toOriginal(box.h)
    })));
  }

  function binContainersOf(setup, binTypes) {
    return binTypes.map(ci => {
      const c = setup.conts[ci];
      return {
        index: ci,
        name: c.name,
        width: setup.toOriginal(c.W),
        depth: setup.toOriginal(c.D),
        height: setup.toOriginal(c.H)
      };
    });
  }

  function compositionsFor(container, k, maxVolume) {
    const { conts, toOriginal } = integerize(container, []);
    const cap = maxVolume === undefined || maxVolume === null
      ? null : null;
    return compositionsOf(conts, k, cap).map(comp => ({
      types: comp.types,
      volume: comp.types.reduce((sum, ci) => {
        const c = conts[ci];
        return sum + toOriginal(c.W) * toOriginal(c.D) * toOriginal(c.H);
      }, 0)
    }));
  }

  function splitTasks(container, items, options = {}) {
    const stability = options.stability !== false;
    const deadline = Date.now() + (options.timeLimitMs ?? 30000);
    const setup = setupProblem(container, items, stability, deadline);
    if (!setup.cands) return { status: "timeout", tasks: [] };
    const { conts, types } = setup;
    const slotTypes = options.binTypes ||
      Array.from({ length: options.k ?? 1 }, () => 0);
    const { candX, candY } = setup.cands;
    const combos = [];
    for (const ci of [...new Set(slotTypes)]) {
      const cont = conts[ci];
      types.forEach((type, ti) => {
        for (const [w, d, h] of type.orientations) {
          if (w <= cont.W && d <= cont.D && h <= cont.H) {
            combos.push({ ci, ti, w, d, h });
          }
        }
      });
    }
    if (!combos.length) return { status: "infeasible", tasks: [] };
    const target = Math.max(1, options.targetTasks ?? 256);
    const perCombo = Math.max(1, Math.ceil(target / combos.length));
    const bx = Math.max(1, Math.ceil(Math.sqrt(perCombo)));
    const by = Math.max(1, Math.ceil(perCombo / bx));
    const bands = (cands, size, limit, count) => {
      const vals = cands.filter(v => v + size <= limit);
      const out = [];
      for (let i = 0; i < count; i++) {
        const lo = Math.floor(i * vals.length / count);
        const hi = Math.floor((i + 1) * vals.length / count);
        if (hi > lo) out.push([vals[lo], vals[hi - 1]]);
      }
      return out;
    };
    const tasks = [];
    for (const c of combos) {
      const cont = conts[c.ci];
      const xBands = bands(candX, c.w, cont.W, bx);
      const yBands = bands(candY, c.d, cont.D, by);
      for (const [xMin, xMax] of xBands) {
        for (const [yMin, yMax] of yBands) {
          tasks.push({
            prefix: [],
            filter: {
              t: c.ti, b: 0, c: c.ci, w: c.w, d: c.d, h: c.h,
              xMin, xMax, yMin, yMax
            }
          });
        }
      }
    }
    tasks.sort((a, b) =>
      (a.filter.xMin === 0 ? 0 : 1) + (a.filter.yMin === 0 ? 0 : 1) -
      ((b.filter.xMin === 0 ? 0 : 1) + (b.filter.yMin === 0 ? 0 : 1)) ||
      a.filter.t - b.filter.t);
    return { status: "tasks", tasks, roundedInput: setup.rounded };
  }

  function solveSubtree(container, items, options = {}) {
    const stability = options.stability !== false;
    const deadline = Date.now() + (options.timeLimitMs ?? 30000);
    const setup = setupProblem(container, items, stability, deadline);
    if (!setup.cands) return { status: "timeout", nodes: 0 };
    const slotTypes = options.binTypes ||
      Array.from({ length: options.k ?? 1 }, () => 0);
    const stats = { nodes: 0 };
    const result = decideCandidates(
      setup.conts, slotTypes, setup.types, setup.cands.candX,
      setup.cands.candY, setup.cands.candZ, stability, deadline, stats,
      options.onProgress ? () => options.onProgress(stats.nodes) : null,
      { prefix: options.prefix || [], filter: options.filter || null });
    if (result.status === "feasible") {
      result.binContainers = binContainersOf(setup, result.binTypes);
      result.bins = toOriginalBinsOf(setup, result.bins);
    }
    result.roundedInput = setup.rounded;
    return result;
  }

  function runHeuristic(container, items, options = {}) {
    const stability = options.stability !== false;
    const deadline = Date.now() + (options.timeLimitMs ?? 2000);
    const expanded = expandQuantities(items);
    const setup = integerize(container, expanded);
    const { conts, intItems, rounded } = setup;
    const full = { ...setup, expanded };
    let compositions;
    if (options.binTypes) {
      compositions = [{ types: options.binTypes }];
    } else {
      compositions = compositionsOf(conts, options.target ?? 1);
    }
    for (const comp of compositions) {
      if (Date.now() >= deadline) break;
      const targetConts = comp.types.map(ci => conts[ci]);
      const found = randomizedHeuristic(
        targetConts, intItems, stability, deadline, options.seed ?? 0);
      if (found) {
        return {
          status: "feasible",
          bins: toOriginalBinsOf(full, found.bins),
          binContainers: binContainersOf(full, found.binTypes),
          roundedInput: rounded
        };
      }
    }
    return { status: "notfound", roundedInput: rounded };
  }

  // proved=true のときだけ (個数, 総体積) が最小。時間上限は目安。
  function solveExact(container, items, options = {}) {
    if (!options || typeof options !== "object") {
      throw new TypeError("options はオブジェクトでなければなりません");
    }
    validateInputs(container, items, options);
    items = expandQuantities(items);
    const stability = options.stability !== false;
    const timeLimitMs = options.timeLimitMs ?? 30000;
    const started = Date.now();
    const deadline = started + timeLimitMs;
    const stats = { nodes: 0 };

    const setup = integerize(container, items);
    const { cont, conts, intItems, rounded, toOriginal } = setup;
    const full = { ...setup, expanded: items };
    const toOriginalBins = intBins => toOriginalBinsOf(full, intBins);
    const itemVolume = intItems.reduce(
      (sum, it) => sum + volumeBig(it.dims), 0n);

    const finishResult = fields => ({
      binContainers: binContainersOf(full, fields.binTypes || []),
      totalVolume: (fields.binTypes || []).reduce((sum, ci) => {
        const c = conts[ci];
        return sum + toOriginal(c.W) * toOriginal(c.D) * toOriginal(c.H);
      }, 0),
      ...fields,
      elapsedMs: Date.now() - started,
      roundedInput: rounded
    });

    if (intItems.length === 0) {
      return finishResult({
        bins: [], binTypes: [], impossible: [],
        proved: !rounded, exact: !rounded,
        lowerBound: 0, upperBound: 0, nodes: 0, timedOut: false
      });
    }

    const impossible = [];
    for (const it of intItems) {
      const fits = uniqueOrientations(it.dims, it.allowRotation)
        .some(([w, d, h]) => conts.some(c =>
          w <= c.W && d <= c.D && h <= c.H));
      if (!fits) impossible.push(it.source);
    }
    if (impossible.length) {
      return finishResult({
        bins: [], binTypes: [], impossible,
        proved: !rounded, exact: !rounded,
        lowerBound: Infinity, upperBound: Infinity, nodes: 0,
        timedOut: false
      });
    }

    const types = buildTypes(conts, intItems);
    let lowerBound = lowerBounds(conts, intItems);

    let best = null;
    const consider = cand => {
      if (!cand || !cand.bins.length) return false;
      if (best && (cand.bins.length > best.bins.length ||
          (cand.bins.length === best.bins.length &&
           cand.volume >= best.volume))) return false;
      best = cand;
      return true;
    };
    for (const it of intItems) {
      let chosen = null;
      for (let ci = 0; ci < conts.length; ci++) {
        const c = conts[ci];
        const orient = uniqueOrientations(it.dims, it.allowRotation)
          .find(([w, d, h]) => w <= c.W && d <= c.D && h <= c.H);
        if (orient && (!chosen || c.volume < conts[chosen.ci].volume)) {
          chosen = { ci, orient };
        }
      }
      const [w, d, h] = chosen.orient;
      const cand = {
        bins: [[{ index: it.index, x: 0, y: 0, z: 0, w, d, h }]],
        binTypes: [chosen.ci],
        volume: conts[chosen.ci].volume
      };
      if (!best) best = cand;
      else {
        best = {
          bins: [...best.bins, ...cand.bins],
          binTypes: [...best.binTypes, ...cand.binTypes],
          volume: best.volume + cand.volume
        };
      }
    }
    let upperBound = best.bins.length;
    let timedOut = false;

    const reportProgress = target => {
      if (typeof options.onProgress === "function") {
        options.onProgress({
          lowerBound, upperBound, nodes: stats.nodes, target,
          bins: toOriginalBins(best.bins),
          binContainers: binContainersOf(full, best.binTypes),
          totalVolume: best.binTypes.reduce((sum, ci) => {
            const c = conts[ci];
            return sum + toOriginal(c.W) * toOriginal(c.D) *
              toOriginal(c.H);
          }, 0),
          elapsedMs: Date.now() - started, roundedInput: rounded
        });
      }
    };
    reportProgress(lowerBound);

    if (Date.now() < deadline) {
      const found = heuristicPack(conts, intItems, stability, deadline);
      if (consider(found)) {
        upperBound = best.bins.length;
        reportProgress(lowerBound);
      }
    }
    if (Date.now() < deadline) {
      const budgetMs = options.heuristicBudgetMs ??
        Math.min(6000, Math.floor(timeLimitMs * 0.4));
      const heurDeadline = Math.min(deadline, Date.now() + budgetMs);
      outer:
      for (let k = lowerBound; k <= upperBound; k++) {
        const comps = compositionsOf(
          conts, k, k === upperBound ? best.volume : null)
          .filter(comp => comp.volume >= itemVolume);
        for (const comp of comps.slice(0, 64)) {
          if (Date.now() >= heurDeadline) break outer;
          const found = randomizedHeuristic(
            comp.types.map(ci => conts[ci]), intItems, stability,
            heurDeadline, options.seed ?? 0);
          if (consider(found)) {
            upperBound = best.bins.length;
            reportProgress(lowerBound);
            if (k < upperBound) continue outer;
          }
        }
      }
    }

    // クリーク下限は安定性なしでのみ妥当（第三の箱が支持を補うため）。
    if (!stability && lowerBound < upperBound && intItems.length <= 24 &&
      Date.now() < deadline) {
      const incompatible = (a, b) => {
        for (const c of conts) {
          if (Date.now() >= deadline) return false;
          const res = decideSeparation(c, [a, b], 1, deadline, stats, null);
          if (res.status !== "infeasible") return false;
        }
        return true;
      };
      const order = [...intItems].sort((a, b) =>
        compareBigDesc(volumeBig(a.dims), volumeBig(b.dims)));
      const clique = [];
      for (const it of order) {
        if (Date.now() >= deadline) break;
        if (clique.every(other => incompatible(it, other))) clique.push(it);
      }
      lowerBound = Math.max(lowerBound, clique.length);
      reportProgress(lowerBound);
    }

    let cands = null;
    if (!options.prepareOnly) {
      if (Date.now() >= deadline) timedOut = true;
      else {
        cands = candidateSets(cont, intItems, stability, deadline);
        if (!cands) timedOut = true;
      }
    }

    let proved = false;
    for (let k = lowerBound;
         !options.prepareOnly && k <= upperBound && !proved && !timedOut;
         k++) {
      const comps = compositionsOf(
        conts, k, k === upperBound ? best.volume : null)
        .filter(comp => comp.volume >= itemVolume);
      if (comps.length > 100000) { timedOut = true; break; }
      let allInfeasible = true;
      for (const comp of comps) {
        if (Date.now() >= deadline) {
          timedOut = true;
          allInfeasible = false;
          break;
        }
        const result = decideCandidates(
          conts, comp.types, types, cands.candX, cands.candY, cands.candZ,
          stability, deadline, stats, () => reportProgress(k));
        if (result.status === "feasible") {
          best = {
            bins: result.bins, binTypes: result.binTypes,
            volume: comp.volume
          };
          upperBound = k;
          lowerBound = k;
          proved = true;
          allInfeasible = false;
          break;
        }
        if (result.status === "timeout") {
          timedOut = true;
          allInfeasible = false;
          break;
        }
      }
      if (proved) break;
      if (allInfeasible) {
        if (k === upperBound) proved = true;
        else {
          lowerBound = k + 1;
          reportProgress(lowerBound);
        }
      }
    }
    if (!proved && Date.now() >= deadline && !options.prepareOnly) {
      timedOut = true;
    }

    if (Date.now() < deadline &&
        !validateBins(best.bins, best.binTypes, conts, stability)) {
      throw new Error("internal error: invalid packing produced");
    }

    const provedFinal = proved && !rounded;
    return finishResult({
      bins: toOriginalBins(best.bins),
      binTypes: best.binTypes,
      impossible: [],
      proved: provedFinal,
      exact: provedFinal,
      lowerBound,
      upperBound,
      nodes: stats.nodes,
      timedOut
    });
  }

  const api = {
    solveExact,
    splitTasks,
    solveSubtree,
    runHeuristic,
    compositionsFor,
    _internals: {
      candidateCoordinates, decideCandidates, validateBins, isSupported
    }
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  global.ExactSolver = api;
})(typeof self !== "undefined" ? self : globalThis);
