const COLORS = [
  "#ef7651", "#4d9de0", "#7db76a", "#a66fd2", "#e5b84b",
  "#52aaa5", "#df6f9d", "#7383bf", "#8eaa61", "#d78650"
];

const $ = (selector, root = document) => root.querySelector(selector);
const itemList = $("#itemList");
const itemTemplate = $("#itemTemplate");

let itemCounter = 0;
let packingResult = null;
let selectedBin = 0;
let viewYaw = Math.PI / 4;
let viewPitch = Math.PI / 5.2;
let viewZoom = 1;
let dragStart = null;
const labelFaceChoices = new Map();
const labelScreenPositions = new Map();

function addItem(values = {}) {
  itemCounter++;
  const fragment = itemTemplate.content.cloneNode(true);
  const row = $(".item-row", fragment);
  const color = COLORS[(itemCounter - 1) % COLORS.length];
  row.style.setProperty("--item-color", color);
  row.dataset.color = color;
  row.dataset.itemIndex = String(itemCounter - 1);

  $(".item-label", row).value = values.label || `箱 ${itemCounter}`;
  $(".item-width", row).value = values.width ?? 200;
  $(".item-depth", row).value = values.depth ?? 150;
  $(".item-height", row).value = values.height ?? 100;
  $(".item-quantity", row).value = values.quantity ?? 1;
  $(".item-rotation", row).checked = values.allowRotation ?? true;

  $(".remove-button", row).addEventListener("click", () => {
    row.remove();
    if (!itemList.children.length) addItem();
  });
  itemList.appendChild(fragment);
}

function reset() {
  $("#containerWidth").value = 400;
  $("#containerDepth").value = 400;
  $("#containerHeight").value = 400;
  $("#searchMode").value = "heuristic";
  $("#stabilityCheck").checked = true;
  $("#searchStatus").textContent =
    "高速な候補探索で最少箱数を推定します。厳密解ではありません。";
  itemList.replaceChildren();
  itemCounter = 0;
  addItem({ label: "箱 1", width: 200, depth: 150, height: 100, quantity: 2 });
  packingResult = null;
  labelFaceChoices.clear();
  labelScreenPositions.clear();
  selectedBin = 0;
  $("#boxCount").textContent = "—";
  $("#fillRate").textContent = "—";
  $("#binTabs").replaceChildren();
  $("#itemLegend").replaceChildren();
  drawEmpty();
}

function readInputs() {
  const container = {
    width: Number($("#containerWidth").value),
    depth: Number($("#containerDepth").value),
    height: Number($("#containerHeight").value)
  };

  const items = [];
  let valid = container.width > 0 && container.depth > 0 && container.height > 0;
  [...itemList.children].forEach((row, index) => {
    const width = Number($(".item-width", row).value);
    const depth = Number($(".item-depth", row).value);
    const height = Number($(".item-height", row).value);
    const quantity = Number($(".item-quantity", row).value);
    const allowRotation = $(".item-rotation", row).checked;
    const label = $(".item-label", row).value.trim() || `箱 ${index + 1}`;

    if (width <= 0 || depth <= 0 || height <= 0 || quantity <= 0 || !Number.isInteger(quantity)) {
      valid = false;
      return;
    }
    for (let i = 0; i < quantity; i++) {
      items.push({
        id: `${index}-${i}`,
        group: index,
        label,
        width,
        depth,
        height,
        allowRotation,
        volume: width * depth * height,
        color: row.dataset.color
      });
    }
  });

  return { container, items, valid };
}

function orientations(item) {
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

function canPlace(bin, w, d, h, x, y, z, container) {
  if (x + w > container.width + 1e-6 ||
      y + d > container.depth + 1e-6 ||
      z + h > container.height + 1e-6) return false;
  const candidate = { x, y, z, w, d, h };
  if (bin.some(box => overlaps(candidate, box))) return false;

  if (z <= 1e-6) return true;
  if (!$("#stabilityCheck")?.checked) return true;

  const topRects = bin
    .filter(box => Math.abs((box.z + box.h) - z) <= 1e-6)
    .map(box => ({
      x: Math.max(x, box.x),
      y: Math.max(y, box.y),
      x2: Math.min(x + w, box.x + box.w),
      y2: Math.min(y + d, box.y + box.d)
    }))
    .filter(rect => rect.x2 > rect.x && rect.y2 > rect.y);

  if (!topRects.length) return false;
  const xs = [...new Set([x, x + w, ...topRects.flatMap(rect => [rect.x, rect.x2])])].sort((a, b) => a - b);
  const ys = [...new Set([y, y + d, ...topRects.flatMap(rect => [rect.y, rect.y2])])].sort((a, b) => a - b);
  let supportedArea = 0;
  for (let ix = 0; ix < xs.length - 1; ix++) {
    const cx = (xs[ix] + xs[ix + 1]) / 2;
    for (let iy = 0; iy < ys.length - 1; iy++) {
      const cy = (ys[iy] + ys[iy + 1]) / 2;
      if (topRects.some(rect => cx >= rect.x && cx <= rect.x2 && cy >= rect.y && cy <= rect.y2)) {
        supportedArea += (xs[ix + 1] - xs[ix]) * (ys[iy + 1] - ys[iy]);
      }
    }
  }
  return supportedArea >= w * d - 1e-6;
}

function candidatePositions(bin) {
  const positions = [{ x: 0, y: 0, z: 0 }];
  for (const box of bin) {
    positions.push({ x: box.x + box.w, y: box.y, z: box.z });
    positions.push({ x: box.x, y: box.y + box.d, z: box.z });
    positions.push({ x: box.x, y: box.y, z: box.z + box.h });
  }
  return positions;
}

function findPlacement(bins, item, container) {
  let best = null;
  for (let binIndex = 0; binIndex < bins.length; binIndex++) {
    const bin = bins[binIndex];
    for (const [w, d, h] of orientations(item)) {
      for (const position of candidatePositions(bin)) {
        if (!canPlace(bin, w, d, h, position.x, position.y, position.z, container)) continue;
        const score = [
          position.z,
          position.y,
          position.x,
          (position.z + h) * (position.z + h),
          w * d * h
        ];
        if (!best || compareScore(score, best.score) < 0) {
          best = {
            binIndex,
            score,
            box: {
              ...item,
              x: position.x,
              y: position.y,
              z: position.z,
              w,
              d,
              h
            }
          };
        }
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

function pack(container, items, strategy = 0) {
  const impossible = items.filter(item =>
    orientations(item).every(([w, d, h]) =>
      w > container.width || d > container.depth || h > container.height)
  );
  if (impossible.length) return { bins: [], impossible };

  const strategies = [
    (a, b) => b.volume - a.volume,
    (a, b) => Math.max(b.width, b.depth, b.height) - Math.max(a.width, a.depth, a.height),
    (a, b) => (b.width * b.depth) - (a.width * a.depth),
    (a, b) => b.height - a.height,
    (a, b) => (b.width * b.depth + b.width * b.height + b.depth * b.height) -
              (a.width * a.depth + a.width * a.height + a.depth * a.height),
    (a, b) => (b.width + b.depth + b.height) - (a.width + a.depth + a.height),
    (a, b) => Math.min(b.width, b.depth, b.height) - Math.min(a.width, a.depth, a.height)
  ];
  const sorted = [...items].sort(strategies[strategy % strategies.length]);
  const bins = [];

  for (const item of sorted) {
    let placement = null;
    for (const existingBin of bins) {
      const candidate = findPlacement([existingBin], item, container);
      if (candidate) {
        const withIndex = { ...candidate, binIndex: bins.indexOf(existingBin) };
        if (!placement || compareScore(withIndex.score, placement.score) < 0) placement = withIndex;
      }
    }

    if (placement) {
      bins[placement.binIndex].push(placement.box);
    } else {
      const newBin = [];
      const candidate = findPlacement([newBin], item, container);
      if (candidate) {
        candidate.binIndex = bins.length;
        bins.push([candidate.box]);
      } else {
        return { bins: [], impossible: [item] };
      }
    }
  }

  return { bins, impossible: [] };
}

function exactPositions(bin) {
  const positions = [{ x: 0, y: 0, z: 0 }];
  for (const box of bin) {
    positions.push({ x: box.x + box.w, y: box.y, z: box.z });
    positions.push({ x: box.x, y: box.y + box.d, z: box.z });
    positions.push({ x: box.x, y: box.y, z: box.z + box.h });
    positions.push({ x: box.x + box.w, y: box.y + box.d, z: box.z });
    positions.push({ x: box.x + box.w, y: box.y, z: box.z + box.h });
    positions.push({ x: box.x, y: box.y + box.d, z: box.z + box.h });
    positions.push({ x: box.x + box.w, y: box.y + box.d, z: box.z + box.h });
  }
  const seen = new Set();
  return positions.filter(position => {
    const key = `${position.x},${position.y},${position.z}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function exactPack(container, items) {
  const impossible = items.filter(item =>
    orientations(item).every(([w, d, h]) =>
      w > container.width || d > container.depth || h > container.height)
  );
  if (impossible.length) return { bins: [], impossible, exact: true, nodes: 0 };

  const containerVolume = container.width * container.depth * container.height;
  const totalVolume = items.reduce((sum, item) => sum + item.volume, 0);
  const lowerBound = Math.max(1, Math.ceil(totalVolume / containerVolume));
  const upper = pack(container, items, 0).bins.length || items.length;
  const deadline = performance.now() + 5000;
  const nodeLimit = 350000;
  let nodes = 0;
  let timedOut = false;

  for (let targetBins = lowerBound; targetBins <= Math.min(items.length, upper); targetBins++) {
    const bins = [];
    const remaining = items.map(item => ({ ...item }));
    const memo = new Set();

    function stateKey(nextRemaining, binStates) {
      const signatures = nextRemaining.map(item =>
        `${item.width}x${item.depth}x${item.height}`
      ).sort();
      const binsKey = binStates
        .map(bin => [...bin].map(box =>
          `${box.x},${box.y},${box.z},${box.w},${box.d},${box.h}`
        ).sort().join("|"))
        .sort()
        .join(";");
      return `${signatures.join(",")}#${binsKey}`;
    }

    function search(nextRemaining) {
      nodes++;
      if (nodes >= nodeLimit || performance.now() >= deadline) {
        timedOut = true;
        return false;
      }
      if (!nextRemaining.length) return true;

      const remainingVolume = nextRemaining.reduce((sum, item) => sum + item.volume, 0);
      const freeVolume = bins.reduce((sum, bin) =>
        sum + bin.reduce((used, box) => used - box.w * box.d * box.h, containerVolume),
        0);
      if (freeVolume < remainingVolume) return false;

      const key = stateKey(nextRemaining, bins);
      if (memo.has(key)) return false;
      memo.add(key);

      let candidates = [];
      for (const item of nextRemaining) {
        const signature = `${item.width}x${item.depth}x${item.height}`;
        if (candidates.some(candidate => candidate.signature === signature)) continue;
        candidates.push({
          item,
          signature,
          volume: item.volume,
          maxEdge: Math.max(item.width, item.depth, item.height)
        });
      }
      candidates.sort((a, b) =>
        b.volume - a.volume ||
        b.maxEdge - a.maxEdge
      );

      for (const candidate of candidates) {
        const itemIndex = nextRemaining.findIndex(item => item === candidate.item);
        const item = nextRemaining[itemIndex];
        const rest = nextRemaining.filter((_, index) => index !== itemIndex);

        const placements = [];
        for (let binIndex = 0; binIndex < bins.length; binIndex++) {
          const bin = bins[binIndex];
          for (const [w, d, h] of orientations(item)) {
            for (const position of exactPositions(bin)) {
              if (canPlace(bin, w, d, h, position.x, position.y, position.z, container)) {
                placements.push({
                  binIndex,
                  box: { ...item, x: position.x, y: position.y, z: position.z, w, d, h }
                });
              }
            }
          }
        }
        if (bins.length < targetBins) {
          for (const [w, d, h] of orientations(item)) {
            if (w <= container.width && d <= container.depth && h <= container.height) {
              placements.push({
                binIndex: bins.length,
                box: { ...item, x: 0, y: 0, z: 0, w, d, h }
              });
            }
          }
        }

        placements.sort((a, b) =>
          a.box.z - b.box.z ||
          a.box.y - b.box.y ||
          a.box.x - b.box.x
        );
        const seenPlacements = new Set();
        for (const placement of placements) {
          const keyPlacement = `${placement.binIndex}:${placement.box.x},${placement.box.y},${placement.box.z}:${placement.box.w},${placement.box.d},${placement.box.h}`;
          if (seenPlacements.has(keyPlacement)) continue;
          seenPlacements.add(keyPlacement);

          if (placement.binIndex === bins.length) bins.push([]);
          bins[placement.binIndex].push(placement.box);
          if (search(rest)) return true;
          bins[placement.binIndex].pop();
          if (!bins[placement.binIndex].length && placement.binIndex === bins.length - 1) bins.pop();
        }
      }
      return false;
    }

    if (search(remaining)) {
      return {
        bins: bins.map(bin => bin.map(box => ({ ...box }))),
        impossible: [],
        exact: true,
        nodes,
        timedOut: false
      };
    }
    if (timedOut) break;
  }

  const heuristic = pack(container, items, 0);
  return {
    ...heuristic,
    exact: false,
    nodes,
    timedOut
  };
}

function calculate() {
  const { container, items, valid } = readInputs();
  if (!valid || items.length === 0) {
    showError("幅・奥行き・高さ・個数を正しく入力してください。");
    return;
  }

  clearError();
  const mode = $("#searchMode").value;
  const finish = () => {
    window.packingResult = packingResult;
    if (packingResult.impossible.length) {
      const names = [...new Set(packingResult.impossible.map(item => item.label))].join("、");
      showError(`次の箱は段ボールに収まりません: ${names}`);
    }

    $("#boxCount").textContent = packingResult.bins.length || "収容不可";
    if (!packingResult.bins.length) {
      $("#fillRate").textContent = "—";
      $("#itemLegend").replaceChildren();
      drawEmpty();
      renderTabs();
      return;
    }

    updateFillRate(0);
    selectedBin = 0;
    renderTabs();
    renderLegend();
    drawPacking();
  };

  if (mode === "exact") {
    $("#searchStatus").textContent = "全組み合わせ探索中...";
    $("#boxCount").textContent = "...";
    try {
      const worker = new Worker("exact-worker.js");
      worker.onmessage = event => {
        packingResult = event.data;
        if (packingResult.exact) {
          $("#searchStatus").textContent =
            `厳密探索完了（探索ノード: ${packingResult.nodes.toLocaleString()}）`;
        } else if (packingResult.timedOut) {
          $("#searchStatus").textContent =
            `探索上限到達（探索ノード: ${packingResult.nodes.toLocaleString()}）。最良候補を表示します。`;
        } else {
          $("#searchStatus").textContent =
            `厳密探索の範囲を確認し、代替候補を表示します（探索ノード: ${packingResult.nodes.toLocaleString()}）`;
        }
        finish();
        worker.terminate();
      };
      worker.onerror = () => {
        packingResult = exactPack(container, items);
        $("#searchStatus").textContent =
          `厳密探索完了（探索ノード: ${packingResult.nodes.toLocaleString()}）`;
        finish();
        worker.terminate();
      };
      worker.postMessage({
        container,
        items,
        stability: $("#stabilityCheck").checked
      });
    } catch (_error) {
      packingResult = exactPack(container, items);
      $("#searchStatus").textContent =
        `厳密探索完了（探索ノード: ${packingResult.nodes.toLocaleString()}）`;
      finish();
    }
    return;
  } else {
    const candidates = Array.from({ length: 7 }, (_, strategy) => pack(container, items, strategy));
    packingResult = candidates
      .filter(result => result.impossible.length === 0)
      .sort((a, b) => a.bins.length - b.bins.length)[0] || candidates[0];
    $("#searchStatus").textContent =
      "高速な候補探索で最少箱数を推定しています。厳密解ではありません。";
  }
  finish();
}

function showError(message) {
  clearError();
  const el = document.createElement("p");
  el.className = "error";
  el.id = "errorMessage";
  el.textContent = message;
  $("#addItemButton").closest(".panel").appendChild(el);
}

function clearError() {
  $("#errorMessage")?.remove();
}

function updateFillRate(binIndex) {
  if (!packingResult?.bins.length) {
    $("#fillRate").textContent = "—";
    return;
  }
  const container = {
    width: Number($("#containerWidth").value),
    depth: Number($("#containerDepth").value),
    height: Number($("#containerHeight").value)
  };
  const bin = packingResult.bins[binIndex];
  const containerVolume = container.width * container.depth * container.height;
  const itemVolume = bin.reduce((sum, box) => sum + box.w * box.d * box.h, 0);
  $("#fillRate").textContent = `${(itemVolume / containerVolume * 100).toFixed(1)}%`;
}

function renderTabs() {
  const tabs = $("#binTabs");
  tabs.replaceChildren();
  if (!packingResult?.bins.length) return;
  packingResult.bins.forEach((_, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `bin-tab${index === selectedBin ? " active" : ""}`;
    button.textContent = String(index + 1);
    button.addEventListener("click", () => {
      selectedBin = index;
      renderTabs();
      updateFillRate(index);
      drawPacking();
    });
    tabs.appendChild(button);
  });
}

function renderLegend() {
  const legend = $("#itemLegend");
  legend.replaceChildren();
  const groups = new Map();
  packingResult.bins.flat().forEach(box => {
    if (!groups.has(box.group)) groups.set(box.group, { label: box.label, color: box.color });
  });
  groups.forEach(group => {
    const item = document.createElement("span");
    item.className = "legend-item";
    item.innerHTML = `<i style="background:${group.color}"></i>${escapeHtml(group.label)}`;
    legend.appendChild(item);
  });
}

function escapeHtml(value) {
  const span = document.createElement("span");
  span.textContent = value;
  return span.innerHTML;
}

function drawEmpty() {
  const canvas = $("#packingCanvas");
  const ctx = canvas.getContext("2d");
  const rect = resizeCanvas();
  ctx.clearRect(0, 0, rect.width, rect.height);
  $("#emptyState").classList.remove("hidden");
}

function resizeCanvas() {
  const canvas = $("#packingCanvas");
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, width: rect.width, height: rect.height };
}

function drawDepthBufferedFaces(ctx, width, height, faces, forward) {
  const buffer = document.createElement("canvas");
  buffer.width = Math.ceil(width);
  buffer.height = Math.ceil(height);
  const bufferCtx = buffer.getContext("2d");
  const image = bufferCtx.createImageData(buffer.width, buffer.height);
  const depth = new Float32Array(buffer.width * buffer.height);
  depth.fill(-Infinity);
  const owner = new Int32Array(buffer.width * buffer.height);
  owner.fill(-1);
  const ownerIds = new Map();

  const rasterTriangle = (a, b, c, worldA, worldB, worldC, color, ownerId) => {
    const minX = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
    const maxX = Math.min(buffer.width - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
    const minY = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
    const maxY = Math.min(buffer.height - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
    const denom = (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
    if (Math.abs(denom) < 0.001) return;

    const depthA = worldA[0] * forward[0] + worldA[1] * forward[1] + worldA[2] * forward[2];
    const depthB = worldB[0] * forward[0] + worldB[1] * forward[1] + worldB[2] * forward[2];
    const depthC = worldC[0] * forward[0] + worldC[1] * forward[1] + worldC[2] * forward[2];

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const w1 = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / denom;
        const w2 = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / denom;
        const w3 = 1 - w1 - w2;
        if (w1 < -0.001 || w2 < -0.001 || w3 < -0.001) continue;

        const pixelDepth = w1 * depthA + w2 * depthB + w3 * depthC;
        const index = y * buffer.width + x;
        if (pixelDepth <= depth[index]) continue;

        depth[index] = pixelDepth;
        owner[index] = ownerId;
        const imageIndex = index * 4;
        image.data[imageIndex] = color[0];
        image.data[imageIndex + 1] = color[1];
        image.data[imageIndex + 2] = color[2];
        image.data[imageIndex + 3] = 255;
      }
    }
  };

  faces.forEach(face => {
    if (!ownerIds.has(face.box.id)) ownerIds.set(face.box.id, ownerIds.size);
    const ownerId = ownerIds.get(face.box.id);
    const projected = face.points.map(point => {
      const relative = [
        point[0] - face.projectTarget[0],
        point[1] - face.projectTarget[1],
        point[2] - face.projectTarget[2]
      ];
      return face.project(relative);
    });

    const raw = parseInt(face.box.color.slice(1), 16);
    const r = Math.min(255, Math.max(0, (raw >> 16) + face.shade));
    const g = Math.min(255, Math.max(0, ((raw >> 8) & 255) + face.shade));
    const b = Math.min(255, Math.max(0, (raw & 255) + face.shade));
    const triangles = [
      [0, 1, 2],
      [0, 2, 3]
    ];
    triangles.forEach(([i0, i1, i2]) => {
      rasterTriangle(
        projected[i0],
        projected[i1],
        projected[i2],
        face.points[i0],
        face.points[i1],
        face.points[i2],
        [r, g, b],
        ownerId
      );
    });
  });

  bufferCtx.putImageData(image, 0, 0);
  ctx.drawImage(buffer, 0, 0);
  return { depth, owner, width: buffer.width, height: buffer.height };
}

function drawBoxSilhouettes(ctx, zInfo) {
  ctx.fillStyle = "#111111";
  for (let y = 0; y < zInfo.height; y++) {
    for (let x = 0; x < zInfo.width; x++) {
      const index = y * zInfo.width + x;
      const owner = zInfo.owner[index];
      if (owner < 0) continue;

      const left = x > 0 ? zInfo.owner[index - 1] : -1;
      const right = x + 1 < zInfo.width ? zInfo.owner[index + 1] : -1;
      const top = y > 0 ? zInfo.owner[index - zInfo.width] : -1;
      const bottom = y + 1 < zInfo.height ? zInfo.owner[index + zInfo.width] : -1;
      if (left !== owner || right !== owner || top !== owner || bottom !== owner) {
        ctx.fillRect(x, y, 1, 1);
      }
    }
  }
}

function drawCleanVisibleEdges(ctx, faces, forward, zInfo) {
  ctx.strokeStyle = "#111111";
  ctx.lineWidth = 0.8;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const edges = [[0,1],[1,2],[2,3],[3,0]];
  faces.forEach(face => {
    edges.forEach(([i0, i1]) => {
      const a = face.points[i0];
      const b = face.points[i1];
      const pa = face.project([
        a[0] - face.projectTarget[0],
        a[1] - face.projectTarget[1],
        a[2] - face.projectTarget[2]
      ]);
      const pb = face.project([
        b[0] - face.projectTarget[0],
        b[1] - face.projectTarget[1],
        b[2] - face.projectTarget[2]
      ]);
      const dx = pb[0] - pa[0];
      const dy = pb[1] - pa[1];
      const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) * 2));
      let segmentStart = null;

      for (let step = 0; step <= steps; step++) {
        const t = step / steps;
        const sx = pa[0] + dx * t;
        const sy = pa[1] + dy * t;
        const world = [
          a[0] + (b[0] - a[0]) * t,
          a[1] + (b[1] - a[1]) * t,
          a[2] + (b[2] - a[2]) * t
        ];
        const edgeDepth = world[0] * forward[0] +
          world[1] * forward[1] +
          world[2] * forward[2];
        const px = Math.round(sx);
        const py = Math.round(sy);
        let visible = false;
        if (px >= 0 && py >= 0 && px < zInfo.width && py < zInfo.height) {
          visible = edgeDepth >= zInfo.depth[py * zInfo.width + px] - 1;
        }

        if (visible) {
          if (!segmentStart) {
            segmentStart = [sx, sy];
          }
        } else if (segmentStart) {
          const tx = pa[0] + dx * ((step - 1) / steps);
          const ty = pa[1] + dy * ((step - 1) / steps);
          ctx.beginPath();
          ctx.moveTo(segmentStart[0], segmentStart[1]);
          ctx.lineTo(tx, ty);
          ctx.stroke();
          segmentStart = null;
        }
      }
      if (segmentStart) {
        ctx.beginPath();
        ctx.moveTo(segmentStart[0], segmentStart[1]);
        ctx.lineTo(pb[0], pb[1]);
        ctx.stroke();
      }
    });
  });
}

function drawPacking() {
  if (!packingResult?.bins.length) return;
  $("#emptyState").classList.add("hidden");
  const { ctx, width, height } = resizeCanvas();
  ctx.clearRect(0, 0, width, height);

  const container = {
    width: Number($("#containerWidth").value),
    depth: Number($("#containerDepth").value),
    height: Number($("#containerHeight").value)
  };
  const bin = packingResult.bins[selectedBin];
  const cp = Math.cos(viewPitch);
  const sp = Math.sin(viewPitch);
  const cy = Math.cos(viewYaw);
  const sy = Math.sin(viewYaw);
  const forward = [
    cp * cy,
    cp * sy,
    sp
  ];
  let right = [forward[1], -forward[0], 0];
  const rightLength = Math.hypot(right[0], right[1]);
  right = rightLength > 0.0001
    ? [right[0] / rightLength, right[1] / rightLength, 0]
    : [1, 0, 0];
  const up = [
    right[1] * forward[2],
    -right[0] * forward[2],
    right[0] * forward[1] - right[1] * forward[0]
  ];

  const target = [container.width / 2, container.depth / 2, container.height / 2];
  const maxHorizontal = Math.max(container.width, container.depth);
  const scale = Math.min(width / (maxHorizontal * 2.05), height / (container.height * 2.15)) * viewZoom;
  const project = ([x, y, z]) => {
    const relative = [x - target[0], y - target[1], z - target[2]];
    const screenX = (relative[0] * right[0] + relative[1] * right[1] + relative[2] * right[2]) * scale;
    const screenY = -(relative[0] * up[0] + relative[1] * up[1] + relative[2] * up[2]) * scale;
    return [width / 2 + screenX, height / 2 + screenY];
  };
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

  const edges = [
    [[0,0,0],[container.width,0,0]], [[container.width,0,0],[container.width,container.depth,0]],
    [[container.width,container.depth,0],[0,container.depth,0]], [[0,container.depth,0],[0,0,0]],
    [[0,0,container.height],[container.width,0,container.height]], [[container.width,0,container.height],[container.width,container.depth,container.height]],
    [[container.width,container.depth,container.height],[0,container.depth,container.height]], [[0,container.depth,container.height],[0,0,container.height]],
    [[0,0,0],[0,0,container.height]], [[container.width,0,0],[container.width,0,container.height]],
    [[container.width,container.depth,0],[container.width,container.depth,container.height]], [[0,container.depth,0],[0,container.depth,container.height]]
  ];
  ctx.strokeStyle = "#111111";
  ctx.lineWidth = 0.8;
  edges.forEach(([a, b]) => {
    const pa = project(a);
    const pb = project(b);
    ctx.beginPath();
    ctx.moveTo(pa[0], pa[1]);
    ctx.lineTo(pb[0], pb[1]);
    ctx.stroke();
  });

  const faces = [];
  bin.forEach(box => {
    const gx = 0;
    const gy = 0;
    const gz = 0;
    const x0 = box.x + gx, x1 = box.x + box.w - gx;
    const y0 = box.y + gy, y1 = box.y + box.d - gy;
    const z0 = box.z + gz, z1 = box.z + box.h - gz;
    const boxDepth = dot(
      [(box.x + box.w / 2), (box.y + box.d / 2), (box.z + box.h / 2)],
      forward
    );
    const boxFaces = [
      { points: [[x0,y0,z0],[x1,y0,z0],[x1,y1,z0],[x0,y1,z0]], normal: [0,0,-1], shade: -24 },
      { points: [[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1]], normal: [0,0,1], shade: 36, top: true },
      { points: [[x0,y0,z0],[x0,y1,z0],[x0,y1,z1],[x0,y0,z1]], normal: [-1,0,0], shade: -22 },
      { points: [[x1,y0,z0],[x1,y1,z0],[x1,y1,z1],[x1,y0,z1]], normal: [1,0,0], shade: 24 },
      { points: [[x0,y0,z0],[x1,y0,z0],[x1,y0,z1],[x0,y0,z1]], normal: [0,-1,0], shade: -16 },
      { points: [[x0,y1,z0],[x1,y1,z0],[x1,y1,z1],[x0,y1,z1]], normal: [0,1,0], shade: 30 }
    ];
    boxFaces.forEach(face => {
      if (dot(face.normal, forward) <= 0) return;
      const center = face.points.reduce((sum, point) => [
        sum[0] + point[0] / 4,
        sum[1] + point[1] / 4,
        sum[2] + point[2] / 4
      ], [0,0,0]);
      faces.push({
        ...face,
        box,
        boxDepth,
        center,
        depth: dot(center, forward),
        projectTarget: target,
        project: relative => [
          width / 2 + (relative[0] * right[0] + relative[1] * right[1] + relative[2] * right[2]) * scale,
          height / 2 - (relative[0] * up[0] + relative[1] * up[1] + relative[2] * up[2]) * scale
        ]
      });
    });
  });

  faces.sort((a, b) => a.boxDepth - b.boxDepth || a.depth - b.depth);
  const zInfo = drawDepthBufferedFaces(ctx, width, height, faces, forward);
  drawCleanVisibleEdges(ctx, faces, forward, zInfo);
  drawBoxSilhouettes(ctx, zInfo);

  const occurrence = new Map();
  bin.forEach(box => {
    const count = (occurrence.get(box.group) || 0) + 1;
    occurrence.set(box.group, count);

    const boxFaces = faces
      .filter(face => face.box === box)
      .map(face => {
        const projected = face.points.map(point => {
          const relative = [
            point[0] - face.projectTarget[0],
            point[1] - face.projectTarget[1],
            point[2] - face.projectTarget[2]
          ];
          return face.project(relative);
        });
        let area = 0;
        for (let i = 0; i < projected.length; i++) {
          const a = projected[i];
          const b = projected[(i + 1) % projected.length];
          area += a[0] * b[1] - b[0] * a[1];
        }
        return { face, projected, area: Math.abs(area) / 2 };
      })
      .sort((a, b) => b.area - a.area);

    const visibleCandidates = [];
    for (const candidate of boxFaces) {
      if (candidate.area < 16 || candidate.projected.length !== 4) continue;

      const [p0, p1, p2, p3] = candidate.projected;
      const worldPoints = candidate.face.points;
      const visibleSamples = [];
      let sampleCount = 0;

      for (let iy = 0; iy <= 4; iy++) {
        const v = iy / 4;
        for (let ix = 0; ix <= 4; ix++) {
          const u = ix / 4;
          sampleCount++;
          const sx =
            p0[0] * (1 - u) * (1 - v) +
            p1[0] * u * (1 - v) +
            p2[0] * u * v +
            p3[0] * (1 - u) * v;
          const sy =
            p0[1] * (1 - u) * (1 - v) +
            p1[1] * u * (1 - v) +
            p2[1] * u * v +
            p3[1] * (1 - u) * v;
          const wx =
            worldPoints[0][0] * (1 - u) * (1 - v) +
            worldPoints[1][0] * u * (1 - v) +
            worldPoints[2][0] * u * v +
            worldPoints[3][0] * (1 - u) * v;
          const wy =
            worldPoints[0][1] * (1 - u) * (1 - v) +
            worldPoints[1][1] * u * (1 - v) +
            worldPoints[2][1] * u * v +
            worldPoints[3][1] * (1 - u) * v;
          const wz =
            worldPoints[0][2] * (1 - u) * (1 - v) +
            worldPoints[1][2] * u * (1 - v) +
            worldPoints[2][2] * u * v +
            worldPoints[3][2] * (1 - u) * v;

          const px = Math.round(sx);
          const py = Math.round(sy);
          if (px < 0 || py < 0 || px >= zInfo.width || py >= zInfo.height) continue;
          const sampleDepth = wx * forward[0] + wy * forward[1] + wz * forward[2];
          if (sampleDepth >= zInfo.depth[py * zInfo.width + px] - 0.5) {
            visibleSamples.push([sx, sy]);
          }
        }
      }

      const visibleRatio = visibleSamples.length / sampleCount;
      if (visibleRatio >= 0.12) {
        const position = visibleSamples.reduce((sum, point) => [
          sum[0] + point[0] / visibleSamples.length,
          sum[1] + point[1] / visibleSamples.length
        ], [0, 0]);
        visibleCandidates.push({
          ...candidate,
          visibleRatio,
          position
        });
      }
    }

    let labelCandidate = null;
    const previousNormal = labelFaceChoices.get(box.id);
    if (previousNormal) {
      labelCandidate = visibleCandidates.find(candidate =>
        candidate.face.normal.join(",") === previousNormal
      );
    }
    if (!labelCandidate && visibleCandidates.length) {
      visibleCandidates.sort((a, b) =>
        b.area * b.visibleRatio - a.area * a.visibleRatio
      );
      labelCandidate = visibleCandidates[0];
    }

    if (labelCandidate) {
      labelFaceChoices.set(box.id, labelCandidate.face.normal.join(","));
    } else {
      labelFaceChoices.delete(box.id);
      labelScreenPositions.delete(box.id);
    }

    const labelPosition = labelCandidate?.position || null;

    if (labelPosition) {
      const previousPosition = labelScreenPositions.get(box.id);
      const smoothing = previousPosition ? 0.18 : 1;
      const x = previousPosition
        ? previousPosition.x + (labelPosition[0] - previousPosition.x) * smoothing
        : labelPosition[0];
      const y = previousPosition
        ? previousPosition.y + (labelPosition[1] - previousPosition.y) * smoothing
        : labelPosition[1];
      labelScreenPositions.set(box.id, { x, y });
      ctx.font = "700 11px Inter, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.strokeStyle = "rgba(255, 255, 255, 0.95)";
      ctx.lineWidth = 3;
      ctx.strokeText(`${box.label}-${count}`, x, y);
      ctx.fillStyle = "rgba(25, 33, 45, 0.78)";
      ctx.fillText(`${box.label}-${count}`, x, y);
    }
  });

  ctx.fillStyle = "#667085";
  ctx.font = "12px Inter, sans-serif";
  ctx.textAlign = "left";
  ctx.fillText(`段ボール ${selectedBin + 1} / ${packingResult.bins.length}`, 18, 28);
}

$("#addItemButton").addEventListener("click", () => addItem());
$("#calculateButton").addEventListener("click", calculate);
$("#resetButton").addEventListener("click", reset);
$("#searchMode").addEventListener("change", () => {
  if ($("#searchMode").value === "exact") {
    $("#searchStatus").textContent =
      "全組み合わせ探索を使用します。箱が多い場合は時間制限があります。";
  } else {
    $("#searchStatus").textContent =
      "高速な候補探索で最少箱数を推定します。厳密解ではありません。";
  }
});
window.addEventListener("resize", () => packingResult?.bins.length ? drawPacking() : drawEmpty());

const canvas = $("#packingCanvas");
canvas.addEventListener("pointerdown", event => {
  dragStart = { x: event.clientX, y: event.clientY, yaw: viewYaw, pitch: viewPitch };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener("pointermove", event => {
  if (!dragStart) return;
  viewYaw = dragStart.yaw + (event.clientX - dragStart.x) * 0.008;
  viewPitch = Math.max(-1.35, Math.min(1.35,
    dragStart.pitch + (event.clientY - dragStart.y) * 0.008));
  if (packingResult?.bins.length) drawPacking();
});
canvas.addEventListener("pointerup", () => { dragStart = null; });
canvas.addEventListener("pointercancel", () => { dragStart = null; });
canvas.addEventListener("wheel", event => {
  event.preventDefault();
  viewZoom = Math.max(0.55, Math.min(1.8,
    viewZoom * (event.deltaY > 0 ? 0.92 : 1.08)));
  if (packingResult?.bins.length) drawPacking();
}, { passive: false });
canvas.addEventListener("dblclick", () => {
  viewYaw = Math.PI / 4;
  viewPitch = Math.PI / 5.2;
  viewZoom = 1;
  if (packingResult?.bins.length) drawPacking();
});

$("#viewTop").addEventListener("click", () => {
  viewYaw = 0;
  viewPitch = Math.PI / 2;
  viewZoom = 1;
  if (packingResult?.bins.length) drawPacking();
});
$("#viewFront").addEventListener("click", () => {
  viewYaw = 0;
  viewPitch = 0;
  viewZoom = 1;
  if (packingResult?.bins.length) drawPacking();
});
$("#viewLeft").addEventListener("click", () => {
  viewYaw = -Math.PI / 2;
  viewPitch = 0;
  viewZoom = 1;
  if (packingResult?.bins.length) drawPacking();
});
$("#viewReset").addEventListener("click", () => {
  viewYaw = Math.PI / 4;
  viewPitch = Math.PI / 5.2;
  viewZoom = 1;
  if (packingResult?.bins.length) drawPacking();
});

reset();
