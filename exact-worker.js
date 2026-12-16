self.onmessage = event => {
  const { container, items, stability } = event.data;
  const deadline = performance.now() + 5000;
  let nodes = 0;
  let timedOut = false;

  function uniqueOrientations(item) {
    if (item.allowRotation === false) {
      return [[item.width, item.depth, item.height]];
    }
    const raw = [
      [item.width, item.depth, item.height],
      [item.width, item.height, item.depth],
      [item.depth, item.width, item.height],
      [item.depth, item.height, item.width],
      [item.height, item.width, item.depth],
      [item.height, item.depth, item.width]
    ];
    const seen = new Set();
    return raw.filter(([w, d, h]) => {
      const key = `${w}x${d}x${h}`;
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

  function supported(bin, candidate) {
    if (!stability || candidate.z <= 1e-6) return true;
    const rects = bin
      .filter(box => Math.abs(box.z + box.h - candidate.z) <= 1e-6)
      .map(box => ({
        x: Math.max(candidate.x, box.x),
        y: Math.max(candidate.y, box.y),
        x2: Math.min(candidate.x + candidate.w, box.x + box.w),
        y2: Math.min(candidate.y + candidate.d, box.y + box.d)
      }))
      .filter(rect => rect.x2 > rect.x && rect.y2 > rect.y);
    if (!rects.length) return false;

    const xs = [...new Set([candidate.x, candidate.x + candidate.w,
      ...rects.flatMap(rect => [rect.x, rect.x2])])].sort((a, b) => a - b);
    const ys = [...new Set([candidate.y, candidate.y + candidate.d,
      ...rects.flatMap(rect => [rect.y, rect.y2])])].sort((a, b) => a - b);
    let area = 0;
    for (let ix = 0; ix < xs.length - 1; ix++) {
      const cx = (xs[ix] + xs[ix + 1]) / 2;
      for (let iy = 0; iy < ys.length - 1; iy++) {
        const cy = (ys[iy] + ys[iy + 1]) / 2;
        if (rects.some(rect => cx >= rect.x && cx <= rect.x2 &&
          cy >= rect.y && cy <= rect.y2)) {
          area += (xs[ix + 1] - xs[ix]) * (ys[iy + 1] - ys[iy]);
        }
      }
    }
    return area >= candidate.w * candidate.d - 1e-6;
  }

  function canPlace(bin, candidate) {
    if (candidate.x + candidate.w > container.width + 1e-6 ||
      candidate.y + candidate.d > container.depth + 1e-6 ||
      candidate.z + candidate.h > container.height + 1e-6) return false;
    if (bin.some(box => overlaps(candidate, box))) return false;
    return supported(bin, candidate);
  }

  function positions(bin) {
    const result = [{ x: 0, y: 0, z: 0 }];
    for (const box of bin) {
      result.push(
        { x: box.x + box.w, y: box.y, z: box.z },
        { x: box.x, y: box.y + box.d, z: box.z },
        { x: box.x, y: box.y, z: box.z + box.h },
        { x: box.x + box.w, y: box.y + box.d, z: box.z },
        { x: box.x + box.w, y: box.y, z: box.z + box.h },
        { x: box.x, y: box.y + box.d, z: box.z + box.h },
        { x: box.x + box.w, y: box.y + box.d, z: box.z + box.h }
      );
    }
    const seen = new Set();
    return result.filter(position => {
      const key = `${position.x},${position.y},${position.z}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  const impossible = items.filter(item =>
    uniqueOrientations(item).every(([w, d, h]) =>
      w > container.width || d > container.depth || h > container.height)
  );
  if (impossible.length) {
    self.postMessage({ bins: [], impossible, exact: true, nodes: 0, timedOut: false });
    return;
  }

  function heuristic() {
    const sorted = [...items].sort((a, b) =>
      b.volume - a.volume || b.width - a.width
    );
    const bins = [];
    for (const item of sorted) {
      let placed = false;
      for (const bin of bins) {
        for (const [w, d, h] of uniqueOrientations(item)) {
          let found = null;
          for (const position of positions(bin)) {
            const candidate = { ...item, x: position.x, y: position.y, z: position.z, w, d, h };
            if (canPlace(bin, candidate)) {
              found = candidate;
              break;
            }
          }
          if (found) {
            bin.push(found);
            placed = true;
            break;
          }
        }
        if (placed) break;
      }
      if (!placed) {
        for (const [w, d, h] of uniqueOrientations(item)) {
          const candidate = { ...item, x: 0, y: 0, z: 0, w, d, h };
          if (canPlace([], candidate)) {
            bins.push([candidate]);
            placed = true;
            break;
          }
        }
      }
      if (!placed) return [];
    }
    return bins;
  }

  const fallback = heuristic();
  const containerVolume = container.width * container.depth * container.height;
  const totalVolume = items.reduce((sum, item) => sum + item.volume, 0);
  const lower = Math.max(1, Math.ceil(totalVolume / containerVolume));
  const upper = fallback.length || items.length;

  for (let target = lower; target <= upper; target++) {
    const bins = [];
    const remaining = [...items];
    const memo = new Set();

    function stateKey(rest) {
      const itemKey = rest.map(item =>
        `${item.width}x${item.depth}x${item.height}`
      ).sort().join(",");
      const binKey = bins
        .map(bin => [...bin].map(box =>
          `${box.x},${box.y},${box.z},${box.w},${box.d},${box.h}`
        ).sort().join("|"))
        .sort().join(";");
      return `${itemKey}#${binKey}`;
    }

    function search(rest) {
      nodes++;
      if (nodes >= 350000 || performance.now() >= deadline) {
        timedOut = true;
        return false;
      }
      if (!rest.length) return true;

      const remainingVolume = rest.reduce((sum, item) => sum + item.volume, 0);
      const usedFreeVolume = bins.reduce((sum, bin) =>
        sum + bin.reduce((used, box) => used + box.w * box.d * box.h, 0),
        0);
      const usedBinsCapacity = bins.length * containerVolume;
      if (usedBinsCapacity - usedFreeVolume < remainingVolume &&
        bins.length === target) return false;

      const key = stateKey(rest);
      if (memo.has(key)) return false;
      memo.add(key);

      const unique = [];
      const signatures = new Set();
      for (const item of rest) {
        const signature = `${item.width}x${item.depth}x${item.height}:${item.allowRotation}`;
        if (signatures.has(signature)) continue;
        signatures.add(signature);
        unique.push(item);
      }
      unique.sort((a, b) =>
        b.volume - a.volume ||
        Math.max(b.width, b.depth, b.height) - Math.max(a.width, a.depth, a.height)
      );

      for (const item of unique) {
        const index = rest.findIndex(restItem => restItem === item);
        const restAfter = rest.filter((_, restIndex) => restIndex !== index);
        const placements = [];

        for (let binIndex = 0; binIndex < bins.length; binIndex++) {
          for (const [w, d, h] of uniqueOrientations(item)) {
            for (const position of positions(bins[binIndex])) {
              const candidate = { ...item, x: position.x, y: position.y, z: position.z, w, d, h };
              if (canPlace(bins[binIndex], candidate)) {
                placements.push({ binIndex, candidate });
              }
            }
          }
        }

        if (bins.length < target) {
          for (const [w, d, h] of uniqueOrientations(item)) {
            const candidate = { ...item, x: 0, y: 0, z: 0, w, d, h };
            if (canPlace([], candidate)) {
              placements.push({ binIndex: bins.length, candidate });
            }
          }
        }

        placements.sort((a, b) =>
          a.candidate.z - b.candidate.z ||
          a.candidate.y - b.candidate.y ||
          a.candidate.x - b.candidate.x
        );

        const seen = new Set();
        for (const placement of placements) {
          const c = placement.candidate;
          const placementKey =
            `${placement.binIndex}:${c.x},${c.y},${c.z}:${c.w},${c.d},${c.h}`;
          if (seen.has(placementKey)) continue;
          seen.add(placementKey);

          if (placement.binIndex === bins.length) bins.push([]);
          bins[placement.binIndex].push(c);
          if (search(restAfter)) return true;
          bins[placement.binIndex].pop();
          if (!bins[placement.binIndex].length &&
            placement.binIndex === bins.length - 1) bins.pop();
        }
      }
      return false;
    }

    if (search(remaining)) {
      self.postMessage({
        bins,
        impossible: [],
        exact: true,
        nodes,
        timedOut: false
      });
      return;
    }
    if (timedOut) break;
  }

  self.postMessage({
    bins: fallback,
    impossible: [],
    exact: false,
    nodes,
    timedOut
  });
};
