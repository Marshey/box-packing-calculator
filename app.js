const COLORS = [
  "#ef7651", "#4d9de0", "#7db76a", "#a66fd2", "#e5b84b",
  "#52aaa5", "#df6f9d", "#7383bf", "#8eaa61", "#d78650"
];

const $ = (selector, root = document) => root.querySelector(selector);
const itemList = $("#itemList");
const itemTemplate = $("#itemTemplate");
const containerList = $("#containerList");
const containerTemplate = $("#containerTemplate");
let currentUnit = "mm";
let resultBinContainers = null;
let presets = SettingsUtils.normalizePresets(null);

let itemCounter = 0;
let packingResult = null;
let resultContainer = null;
let exactRunId = 0;
let suppressInvalidate = false;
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
    invalidateResult();
  });
  $(".duplicate-button", row).addEventListener("click", () => {
    addItem({
      label: $(".item-label", row).value,
      width: $(".item-width", row).value,
      depth: $(".item-depth", row).value,
      height: $(".item-height", row).value,
      quantity: $(".item-quantity", row).value,
      allowRotation: $(".item-rotation", row).checked
    });
    invalidateResult();
  });
  itemList.appendChild(fragment);
}

let containerCounter = 0;
function addContainer(values = {}) {
  containerCounter++;
  const fragment = containerTemplate.content.cloneNode(true);
  const row = $(".container-row", fragment);
  $(".container-name", row).value =
    values.name || "";
  $(".container-width", row).value = values.width ?? 400;
  $(".container-depth", row).value = values.depth ?? 400;
  $(".container-height", row).value = values.height ?? 400;
  $(".remove-button", row).addEventListener("click", () => {
    row.remove();
    if (!containerList.children.length) addContainer();
    invalidateResult();
  });
  $(".save-preset-button", row).addEventListener("click", () => {
    const preset = {
      name: $(".container-name", row).value.trim() ||
        `${$(".container-width", row).value}×${$(".container-depth", row).value}×${$(".container-height", row).value}`,
      width: SettingsUtils.toMm($(".container-width", row).value, currentUnit),
      depth: SettingsUtils.toMm($(".container-depth", row).value, currentUnit),
      height: SettingsUtils.toMm($(".container-height", row).value, currentUnit)
    };
    if (![preset.width, preset.depth, preset.height]
        .every(v => Number.isFinite(v) && v > 0)) return;
    presets = presets.filter(p => p.name !== preset.name);
    presets.push(preset);
    savePresets();
    renderPresets(preset.name);
    $("#searchStatus").textContent = `プリセット「${preset.name}」を保存しました。`;
  });
  containerList.appendChild(fragment);
}

function reset(clearSaved = false) {
  suppressInvalidate = true;
  exactRunId++;
  if (exactHandle) { exactHandle.cancel(); exactHandle = null; }
  exactProgress = null;
  $("#cancelSearchButton").hidden = true;
  currentUnit = "mm";
  $("#unitSelect").value = "mm";
  containerList.replaceChildren();
  containerCounter = 0;
  addContainer({ width: 400, depth: 400, height: 400 });
  $("#searchMode").value = "heuristic";
  $("#timeLimitSelect").value = "30";
  $("#stabilityCheck").checked = true;
  $("#searchStatus").textContent =
    "";
  itemList.replaceChildren();
  itemCounter = 0;
  addItem({ label: "箱 1", width: 200, depth: 150, height: 100, quantity: 2 });
  packingResult = null;
  resultContainer = null;
  resultBinContainers = null;
  suppressInvalidate = false;
  labelFaceChoices.clear();
  labelScreenPositions.clear();
  selectedBin = 0;
  $("#boxCount").textContent = "—";
  $("#fillRate").textContent = "—";
  $("#binCombination").textContent = "";
  $("#binTabs").replaceChildren();
  $("#itemLegend").replaceChildren();
  if (clearSaved) {
    storageRemove(STATE_KEY);
    const names = new Set(presets.map(p => p.name));
    for (const preset of SettingsUtils.DEFAULT_PRESETS) {
      if (!names.has(preset.name)) presets.push({ ...preset });
    }
    savePresets();
    renderPresets();
  }
  drawEmpty();
}

// 厳密探索には寸法を十進文字列のまま渡す（桁落ちを避けるため）。
function readInputs() {
  const containers = [];
  const containersText = [];
  let valid = true;
  [...containerList.children].forEach((row, index) => {
    const name = $(".container-name", row).value.trim();
    const text = {
      name,
      width: SettingsUtils.toMmText($(".container-width", row).value, currentUnit),
      depth: SettingsUtils.toMmText($(".container-depth", row).value, currentUnit),
      height: SettingsUtils.toMmText($(".container-height", row).value, currentUnit)
    };
    const container = {
      name,
      width: Number(text.width),
      depth: Number(text.depth),
      height: Number(text.height)
    };
    if (![container.width, container.depth, container.height]
        .every(v => Number.isFinite(v) && v > 0)) valid = false;
    containers.push(container);
    containersText.push(text);
  });
  if (!containers.length) valid = false;

  const items = [];
  [...itemList.children].forEach((row, index) => {
    const widthText = SettingsUtils.toMmText(
      $(".item-width", row).value, currentUnit);
    const depthText = SettingsUtils.toMmText(
      $(".item-depth", row).value, currentUnit);
    const heightText = SettingsUtils.toMmText(
      $(".item-height", row).value, currentUnit);
    const width = Number(widthText);
    const depth = Number(depthText);
    const height = Number(heightText);
    const quantity = Number($(".item-quantity", row).value);
    const allowRotation = $(".item-rotation", row).checked;
    const label = $(".item-label", row).value.trim() || `箱 ${index + 1}`;
    if (![width, depth, height].every(v => Number.isFinite(v) && v > 0) ||
      quantity <= 0 || !Number.isInteger(quantity)) {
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
        widthText,
        depthText,
        heightText,
        allowRotation,
        volume: width * depth * height,
        color: row.dataset.color
      });
    }
  });
  if (items.length > 10000) valid = false;
  return { containers, containersText, items, valid };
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

function canPlace(bin, w, d, h, x, y, z, container, stability = true) {
  if (x + w > container.width + 1e-6 ||
      y + d > container.depth + 1e-6 ||
      z + h > container.height + 1e-6) return false;
  const candidate = { x, y, z, w, d, h };
  if (bin.some(box => overlaps(candidate, box))) return false;

  if (z <= 1e-6) return true;
  if (!stability) return true;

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

function findPlacement(bins, binContainers, item, stability = true) {
  let best = null;
  for (let binIndex = 0; binIndex < bins.length; binIndex++) {
    const bin = bins[binIndex];
    const container = binContainers[binIndex];
    for (const [w, d, h] of orientations(item)) {
      for (const position of candidatePositions(bin)) {
        if (!canPlace(bin, w, d, h, position.x, position.y, position.z, container, stability)) continue;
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
            box: { ...item, x: position.x, y: position.y, z: position.z, w, d, h }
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

function pack(containers, items, strategy = 0, stability = true) {
  const list = Array.isArray(containers) ? containers : [containers];
  const impossible = items.filter(item =>
    orientations(item).every(([w, d, h]) => list.every(container =>
      w > container.width || d > container.depth || h > container.height))
  );
  if (impossible.length) return { bins: [], binContainers: [], impossible };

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
  const pref = strategy % 2 === 0 ? 1 : -1;
  const contOrder = list.map((c, i) => i).sort((a, b) =>
    pref * (list[a].width * list[a].depth * list[a].height -
            list[b].width * list[b].depth * list[b].height));
  const bins = [];
  const binContainers = [];

  for (const item of sorted) {
    let placement = null;
    for (let bi = 0; bi < bins.length; bi++) {
      const candidate = findPlacement(
        [bins[bi]], [binContainers[bi]], item, stability);
      if (candidate) {
        const withIndex = { ...candidate, binIndex: bi };
        if (!placement || compareScore(withIndex.score, placement.score) < 0) {
          placement = withIndex;
        }
      }
    }
    if (placement) {
      bins[placement.binIndex].push(placement.box);
    } else {
      let placed = false;
      for (const ci of contOrder) {
        const candidate = findPlacement([[]], [list[ci]], item, stability);
        if (candidate) {
          bins.push([candidate.box]);
          binContainers.push({ ...list[ci], index: ci });
          placed = true;
          break;
        }
      }
      if (!placed) return { bins: [], binContainers: [], impossible: [item] };
    }
  }
  const totalVolume = binContainers.reduce(
    (sum, c) => sum + c.width * c.depth * c.height, 0);
  return { bins, binContainers, totalVolume, impossible: [] };
}

function exactStatusText(result) {
  const nodes = (result.nodes ?? 0).toLocaleString();
  if (result.roundedInput) {
    if (result.impossible?.length) {
      return "寸法を丸めました。丸めた寸法では段ボールに" +
        "収まらない箱があります。小数第12位以内で入力してください。";
    }
    if (result.cancelled) {
      return "寸法を丸めました。探索を中止したため、" +
        "表示は高速探索の配置です。" +
        "小数第12位以内で入力してください。";
    }
    return `寸法を丸めました。丸めた問題では下限 ` +
      `${result.lowerBound}箱 〜 上限 ${result.upperBound}箱 です。` +
      `小数第12位以内で入力してください（探索ノード: ${nodes}）`;
  }
  if (result.impossible?.length) {
    return "段ボールに収まらない箱があります。";
  }
  if (result.proved) {
    return `最小値: ${result.bins.length}箱（探索ノード: ${nodes}）`;
  }
  const reason = result.cancelled ? "探索を中止しました" : "時間上限に達しました";
  return `${reason}。最小値は下限 ${result.lowerBound}箱 〜 ` +
    `上限 ${result.upperBound}箱 の範囲です。上限の配置を表示します` +
    `（探索ノード: ${nodes}）`;
}

let exactHandle = null;
let exactProgress = null;

function invalidateResult() {
  if (suppressInvalidate) return;
  const wasRunning = exactHandle !== null;
  exactRunId++;
  if (exactHandle) { exactHandle.cancel(); exactHandle = null; }
  exactProgress = null;
  $("#cancelSearchButton").hidden = true;
  if (packingResult || wasRunning) {
    packingResult = null;
    resultContainer = null;
    resultBinContainers = null;
    window.packingResult = null;
    $("#boxCount").textContent = "—";
    $("#fillRate").textContent = "—";
    $("#binCombination").textContent = "";
    $("#binTabs").replaceChildren();
    $("#itemLegend").replaceChildren();
    $("#searchStatus").textContent =
      "入力が変更されました。再度「計算」を押してください。";
    persistState({ settings: collectSettings(), result: null });
    drawEmpty();
  }
}

function combinationText(binContainers) {
  if (!binContainers?.length) return "";
  const counts = new Map();
  for (const c of binContainers) {
    const label = c.name && !/^段ボール( \d+)?$/.test(c.name) ? c.name :
      `${c.width}×${c.depth}×${c.height}`;
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return [...counts].map(([label, n]) => `${label}×${n}`).join("、");
}

function renderResult(keepBin = false) {
  window.packingResult = packingResult;
  resultBinContainers = packingResult.binContainers || resultBinContainers;
  $("#binCombination").textContent =
    combinationText(resultBinContainers);
  if (packingResult.impossible.length && !packingResult.roundedInput) {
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

  if (!keepBin) selectedBin = 0;
  selectedBin = Math.min(selectedBin, packingResult.bins.length - 1);
  updateFillRate(selectedBin);
  renderTabs();
  renderLegend();
  drawPacking();
}

function calculate() {
  const { containers, containersText, items, valid } = readInputs();
  if (!valid || items.length === 0) {
    showError("幅・奥行き・高さ・個数を正しく入力してください（個数の合計は10000まで）。");
    return;
  }

  clearError();
  const snapshot = structuredClone({
    containers,
    containersText,
    items,
    mode: $("#searchMode").value,
    stability: $("#stabilityCheck").checked,
    timeLimitSec: Number($("#timeLimitSelect").value)
  });
  resultContainer = snapshot.containers[0];
  resultBinContainers = null;
  const finish = () => {
    renderResult();
    persistState({
      settings: collectSettings(),
      container: resultContainer,
      status: $("#searchStatus").textContent,
      selectedBin,
      result: serializeResult(packingResult)
    });
  };

  if (snapshot.mode === "exact") {
    const { stability } = snapshot;
    const timeLimitMs = snapshot.timeLimitSec > 0
      ? snapshot.timeLimitSec * 1000 : Infinity;
    const exactContainer = snapshot.containersText;
    const exactItems = snapshot.items.map(item => ({
      ...item,
      width: item.widthText,
      depth: item.depthText,
      height: item.heightText
    }));
    const runId = ++exactRunId;
    $("#searchStatus").textContent = "厳密探索中...";
    $("#boxCount").textContent = "...";
    const cancelButton = $("#cancelSearchButton");
    cancelButton.hidden = false;
    exactProgress = null;

    const finishExact = result => {
      if (runId !== exactRunId) return;
      packingResult = result;
      $("#searchStatus").textContent = exactStatusText(result);
      cancelButton.hidden = true;
      exactHandle = null;
      finish();
    };
    const failExact = error => {
      if (runId !== exactRunId) return;
      cancelButton.hidden = true;
      exactHandle = null;
      $("#boxCount").textContent = "—";
      $("#searchStatus").textContent = "厳密探索を実行できませんでした。";
      showError(String(error?.message || error));
    };
    const runSync = () => {
      try {
        finishExact(ExactSolver.solveExact(exactContainer, exactItems, {
          stability, timeLimitMs
        }));
      } catch (error) {
        failExact(error);
      }
    };

    cancelButton.onclick = () => {
      if (runId !== exactRunId) return;
      if (exactHandle) {
        exactHandle.cancel();
        exactHandle = null;
      }
      const candidates = Array.from({ length: 7 }, (_, s) =>
        pack(snapshot.containers, snapshot.items, s, stability))
        .filter(r => r.impossible.length === 0)
        .sort((a, b) => a.bins.length - b.bins.length ||
          a.totalVolume - b.totalVolume);
      const interim = exactProgress?.bins?.length ? {
        bins: exactProgress.bins,
        binContainers: exactProgress.binContainers,
        totalVolume: exactProgress.totalVolume,
        impossible: []
      } : null;
      const fallback = [interim, ...candidates].filter(Boolean)
        .sort((a, b) => a.bins.length - b.bins.length ||
          (a.totalVolume ?? Infinity) - (b.totalVolume ?? Infinity))[0] ||
        pack(snapshot.containers, snapshot.items, 0, stability);
      finishExact({
        ...fallback,
        proved: false,
        cancelled: true,
        roundedInput: exactProgress?.roundedInput ?? false,
        lowerBound: Math.min(
          exactProgress?.lowerBound ?? 1, fallback.bins.length || 1),
        upperBound: fallback.bins.length,
        nodes: exactProgress?.nodes ?? 0
      });
    };

    const spawnWorker = () => {
      if (window.EXACT_WORKER_SOURCE) {
        try {
          const blob = new Blob([window.EXACT_WORKER_SOURCE],
            { type: "text/javascript" });
          return new Worker(URL.createObjectURL(blob));
        } catch {}
      }
      return new Worker("exact-worker.js");
    };
    try {
      const workerCount = Math.max(1, Math.min(4,
        navigator.hardwareConcurrency || 1));
      exactHandle = ExactParallel.startParallelSolve({
        spawnWorker,
        workerCount,
        container: exactContainer,
        items: exactItems,
        stability,
        timeLimitMs,
        onProgress: data => {
          if (runId !== exactRunId) return;
          const improved = data.bins?.length &&
            (!exactProgress?.bins?.length ||
             data.bins.length < exactProgress.bins.length ||
             (data.bins.length === exactProgress.bins.length &&
              (data.totalVolume ?? Infinity) <
                (exactProgress.totalVolume ?? Infinity)));
          exactProgress = { ...exactProgress, ...data };
          $("#searchStatus").textContent =
            `厳密探索中... 下限 ${data.lowerBound}箱 〜 上限 ${data.upperBound}箱` +
            `（探索ノード: ${data.nodes.toLocaleString()}）` +
            (data.roundedInput ? " ※寸法を丸めています" : "");
          if (improved) {
            packingResult = {
              bins: data.bins,
              binContainers: data.binContainers,
              totalVolume: data.totalVolume,
              impossible: []
            };
            renderResult(true);
          }
        }
      });
      exactHandle.promise.then(result => {
        if (runId !== exactRunId || result.cancelled) return;
        finishExact(result);
      }).catch(() => {
        if (runId !== exactRunId) return;
        exactHandle = null;
        runSync();
      });
    } catch {
      exactHandle = null;
      runSync();
    }
    return;
  } else {
    const candidates = Array.from({ length: 7 }, (_, strategy) =>
      pack(snapshot.containers, snapshot.items, strategy, snapshot.stability));
    packingResult = candidates
      .filter(result => result.impossible.length === 0)
      .sort((a, b) => a.bins.length - b.bins.length ||
        a.totalVolume - b.totalVolume)[0] || candidates[0];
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
  const container = resultBinContainers?.[binIndex] || resultContainer;
  if (!container) return;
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
    const name = resultBinContainers?.[index]?.name;
    button.textContent = String(index + 1);
    if (name) button.title = name;
    button.addEventListener("click", () => {
      selectedBin = index;
      renderTabs();
      updateFillRate(index);
      drawPacking();
      try {
        const state = JSON.parse(storageGet(STATE_KEY) || "null");
        if (state?.result) {
          state.selectedBin = index;
          persistState(state);
        }
      } catch {}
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
  ctx.fillStyle = canvasColors().edge;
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
  ctx.strokeStyle = canvasColors().edge;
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

  const container = resultBinContainers?.[selectedBin] || resultContainer;
  if (!container) return;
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
  ctx.strokeStyle = canvasColors().edge;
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
      ctx.strokeStyle = canvasColors().labelStroke;
      ctx.lineWidth = 3;
      ctx.strokeText(`${box.label}-${count}`, x, y);
      ctx.fillStyle = canvasColors().labelFill;
      ctx.fillText(`${box.label}-${count}`, x, y);
    }
  });

  ctx.fillStyle = canvasColors().caption;
  ctx.font = "12px Inter, sans-serif";
  ctx.textAlign = "left";
  const binName = resultBinContainers?.[selectedBin]?.name;
  ctx.fillText(
    `${selectedBin + 1} / ${packingResult.bins.length}` +
    (binName ? `（${binName}）` : ""), 18, 28);
}

$("#addItemButton").addEventListener("click", () => {
  addItem();
  invalidateResult();
});
$("#calculateButton").addEventListener("click", calculate);
$("#resetButton").addEventListener("click", () => reset(true));
$("#searchMode").addEventListener("change", () => {
  if ($("#searchMode").value === "exact") {
    $("#searchStatus").textContent =
      "厳密探索を使用します。時間上限を超えた場合は下限と上限を表示します。";
  } else {
    $("#searchStatus").textContent =
      "";
  }
});
document.addEventListener("input", event => {
  if (event.target.closest(".controls")) invalidateResult();
});
document.addEventListener("change", event => {
  if (event.target.closest(".controls")) invalidateResult();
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

const THEME_KEY = "box-packing-theme";
const STATE_KEY = "box-packing-state";
const storageBackend = (() => {
  try {
    localStorage.setItem("__box_packing_test__", "1");
    localStorage.removeItem("__box_packing_test__");
    return "local";
  } catch {
    return "cookie";
  }
})();

function storageGet(key) {
  try {
    if (storageBackend === "local") return localStorage.getItem(key);
    const match = document.cookie.match(
      new RegExp("(?:^|; )" + key + "=([^;]*)"));
    return match ? decodeURIComponent(match[1]) : null;
  } catch {
    return null;
  }
}

function storageSet(key, value) {
  if (storageBackend === "local") {
    localStorage.setItem(key, value);
    return;
  }
  const encoded = encodeURIComponent(value);
  if (key.length + encoded.length > 3800) throw new Error("too large");
  document.cookie = `${key}=${encoded}; max-age=31536000; path=/; SameSite=Lax`;
}

function storageRemove(key) {
  try {
    if (storageBackend === "local") localStorage.removeItem(key);
    else document.cookie = `${key}=; max-age=0; path=/; SameSite=Lax`;
  } catch {}
}

function canvasColors() {
  return document.documentElement.dataset.theme === "dark"
    ? { edge: "#e8edf3", labelStroke: "rgba(10, 14, 20, 0.9)",
        labelFill: "rgba(240, 244, 248, 0.92)", caption: "#9aa7b5" }
    : { edge: "#111111", labelStroke: "rgba(255, 255, 255, 0.95)",
        labelFill: "rgba(25, 33, 45, 0.78)", caption: "#667085" };
}

function applyTheme(theme, save = false) {
  document.documentElement.dataset.theme = theme;
  $("#themeButton").textContent = theme === "dark" ? "ライト" : "ダーク";
  $("#themeButton").setAttribute("aria-pressed", String(theme === "dark"));
  if (save) {
    try { storageSet(THEME_KEY, theme); } catch {}
  }
  if (packingResult?.bins.length) drawPacking();
  else drawEmpty();
}

function initTheme() {
  const saved = storageGet(THEME_KEY);
  const theme = saved === "dark" || saved === "light"
    ? saved
    : document.documentElement.dataset.theme === "dark" ||
        matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  applyTheme(theme);
  $("#themeButton").addEventListener("click", () => {
    applyTheme(
      document.documentElement.dataset.theme === "dark" ? "light" : "dark",
      true);
  });
  matchMedia("(prefers-color-scheme: dark)")
    .addEventListener?.("change", event => {
      if (!storageGet(THEME_KEY)) applyTheme(event.matches ? "dark" : "light");
    });
}

function serializeResult(result) {
  if (!result) return null;
  const bound = value => Number.isFinite(value) ? value : null;
  return {
    bins: result.bins.map(bin => bin.map(box => ({
      id: box.id, group: box.group, label: box.label, color: box.color,
      x: box.x, y: box.y, z: box.z, w: box.w, d: box.d, h: box.h
    }))),
    binContainers: result.binContainers || null,
    totalVolume: result.totalVolume ?? null,
    impossible: (result.impossible || []).map(item => ({ label: item.label })),
    proved: !!result.proved,
    cancelled: !!result.cancelled,
    timedOut: !!result.timedOut,
    roundedInput: !!result.roundedInput,
    lowerBound: bound(result.lowerBound),
    upperBound: bound(result.upperBound),
    nodes: result.nodes ?? 0
  };
}

function persistState(state) {
  try {
    storageSet(STATE_KEY, JSON.stringify({ version: 1, ...state }));
  } catch {
    try {
      storageSet(STATE_KEY, JSON.stringify(
        { version: 1, settings: state.settings, result: null }));
    } catch {}
  }
}

function restoreState() {
  let state = null;
  try {
    state = JSON.parse(storageGet(STATE_KEY) || "null");
  } catch {}
  if (!state || typeof state !== "object" || !state.settings) return false;
  applySettings(state.settings);
  const result = state.result;
  const validBox = box => box && [box.x, box.y, box.z, box.w, box.d, box.h]
    .every(value => Number.isFinite(value));
  if (!result || !Array.isArray(result.bins) ||
      !result.bins.every(bin => Array.isArray(bin) && bin.every(validBox))) {
    $("#boxCount").textContent = "—";
    $("#fillRate").textContent = "—";
    drawEmpty();
    $("#searchStatus").textContent = $("#searchMode").value === "exact"
      ? "厳密探索を使用します。時間上限を超えた場合は下限と上限を表示します。"
      : "";
    return true;
  }
  packingResult = {
    ...result,
    impossible: Array.isArray(result.impossible) ? result.impossible : [],
    lowerBound: result.lowerBound ?? Infinity,
    upperBound: result.upperBound ?? Infinity
  };
  resultContainer = state.container ||
    state.result.binContainers?.[0] || null;
  resultBinContainers = state.result.binContainers || null;
  selectedBin = Number.isInteger(state.selectedBin) ? state.selectedBin : 0;
  renderResult(true);
  if (typeof state.status === "string" && state.status) {
    $("#searchStatus").textContent = `${state.status}（前回の結果）`;
  }
  return true;
}

initTheme();
initPresets();
const sharedParam = new URLSearchParams(location.search).get("s");
let sharedApplied = false;
if (sharedParam) {
  try {
    applySettings(SettingsUtils.decodeSettings(sharedParam));
    sharedApplied = true;
  } catch {}
}
if (!sharedApplied && !restoreState()) reset();

// 隠しデモ: タイトル5回タップでランダムな箱を追加して計算。
(() => {
  const title = document.querySelector(".app-header h1");
  if (!title) return;
  title.style.cursor = "default";
  title.style.userSelect = "none";
  let taps = [];
  title.addEventListener("click", () => {
    const now = performance.now();
    taps = taps.filter(t => now - t < 3000);
    taps.push(now);
    if (taps.length < 5) return;
    taps = [];
    const firstRow = containerList.querySelector(".container-row");
    const cw = SettingsUtils.toMm(
      $(".container-width", firstRow).value, currentUnit) || 400;
    const cd = SettingsUtils.toMm(
      $(".container-depth", firstRow).value, currentUnit) || 400;
    const ch = SettingsUtils.toMm(
      $(".container-height", firstRow).value, currentUnit) || 400;
    const randDim = size =>
      Math.max(1, Math.round(size * (2 + Math.random() * 2) / 8));
    const types = 4 + Math.floor(Math.random() * 3);
    let total = 6 + Math.floor(Math.random() * 7);
    for (let i = 0; i < types; i++) {
      const quantity = i === types - 1
        ? Math.max(1, total)
        : 1 + Math.floor(Math.random() * Math.max(1, total - (types - i - 1)));
      total -= quantity;
      addItem({
        width: SettingsUtils.fromMm(randDim(cw), currentUnit),
        depth: SettingsUtils.fromMm(randDim(cd), currentUnit),
        height: SettingsUtils.fromMm(randDim(ch), currentUnit),
        quantity
      });
    }
    calculate();
  });
})();

function collectSettings() {
  const dim = (row, selector) =>
    SettingsUtils.toMm($(selector, row).value, currentUnit);
  return {
    version: 2,
    containers: [...containerList.querySelectorAll(".container-row")]
      .map(row => ({
        name: $(".container-name", row).value,
        width: dim(row, ".container-width"),
        depth: dim(row, ".container-depth"),
        height: dim(row, ".container-height")
      })),
    searchMode: $("#searchMode").value,
    stability: $("#stabilityCheck").checked,
    timeLimitSec: Number($("#timeLimitSelect").value),
    unit: currentUnit,
    items: [...itemList.querySelectorAll(".item-row")].map(row => ({
      label: $(".item-label", row).value,
      width: dim(row, ".item-width"),
      depth: dim(row, ".item-depth"),
      height: dim(row, ".item-height"),
      quantity: Number($(".item-quantity", row).value),
      allowRotation: $(".item-rotation", row).checked
    }))
  };
}

function applySettings(settings) {
  const num = (value, fallback) =>
    Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback;
  suppressInvalidate = true;
  currentUnit = settings.unit === "cm" ? "cm" : "mm";
  $("#unitSelect").value = currentUnit;
  const disp = value => SettingsUtils.fromMm(value, currentUnit);
  const containers = Array.isArray(settings.containers) &&
      settings.containers.length
    ? settings.containers
    : [settings.container || {}];
  containerList.replaceChildren();
  containerCounter = 0;
  for (const c of containers) {
    addContainer({
      name: typeof c.name === "string" ? c.name : undefined,
      width: disp(num(c.width, 400)),
      depth: disp(num(c.depth, 400)),
      height: disp(num(c.height, 400))
    });
  }
  $("#searchMode").value = settings.searchMode === "exact" ? "exact" : "heuristic";
  $("#stabilityCheck").checked = settings.stability !== false;
  $("#timeLimitSelect").value =
    [10, 30, 60, 0].includes(Number(settings.timeLimitSec))
      ? String(Number(settings.timeLimitSec)) : "30";
  itemList.replaceChildren();
  itemCounter = 0;
  const items = Array.isArray(settings.items) && settings.items.length
    ? settings.items : [{}];
  for (const item of items) {
    addItem({
      label: typeof item.label === "string" ? item.label : undefined,
      width: disp(num(item.width, 200)),
      depth: disp(num(item.depth, 150)),
      height: disp(num(item.height, 100)),
      quantity: Math.max(1, Math.round(num(item.quantity, 1))),
      allowRotation: item.allowRotation !== false
    });
  }
  suppressInvalidate = false;
  invalidateResult();
}

const PRESET_KEY = "box-packing-presets";
function savePresets() {
  try { storageSet(PRESET_KEY, JSON.stringify(presets)); } catch {}
}
function renderPresets(selectedName) {
  const select = $("#presetSelect");
  select.replaceChildren();
  presets.forEach((preset, index) => {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent =
      `${preset.name}（${preset.width}×${preset.depth}×${preset.height}）`;
    if (preset.name === selectedName) option.selected = true;
    select.appendChild(option);
  });
}
function initPresets() {
  try {
    presets = SettingsUtils.normalizePresets(
      JSON.parse(storageGet(PRESET_KEY) || "null"));
  } catch {
    presets = SettingsUtils.normalizePresets(null);
  }
  renderPresets();
  $("#addPresetButton").addEventListener("click", () => {
    const preset = presets[Number($("#presetSelect").value)];
    if (!preset) return;
    addContainer({
      name: preset.name,
      width: SettingsUtils.fromMm(preset.width, currentUnit),
      depth: SettingsUtils.fromMm(preset.depth, currentUnit),
      height: SettingsUtils.fromMm(preset.height, currentUnit)
    });
    invalidateResult();
  });
  $("#deletePresetButton").addEventListener("click", () => {
    const index = Number($("#presetSelect").value);
    if (!presets[index]) return;
    presets.splice(index, 1);
    savePresets();
    renderPresets();
  });
  $("#addContainerButton").addEventListener("click", () => {
    addContainer({
      width: SettingsUtils.fromMm(400, currentUnit),
      depth: SettingsUtils.fromMm(400, currentUnit),
      height: SettingsUtils.fromMm(400, currentUnit)
    });
    invalidateResult();
  });
}

$("#unitSelect").addEventListener("change", () => {
  const next = $("#unitSelect").value === "cm" ? "cm" : "mm";
  if (next === currentUnit) return;
  const convert = input => {
    const mm = SettingsUtils.toMmText(input.value, currentUnit);
    input.value = SettingsUtils.fromMmText(mm, next);
  };
  document.querySelectorAll(
    ".container-width, .container-depth, .container-height, " +
    ".item-width, .item-depth, .item-height").forEach(convert);
  currentUnit = next;
  persistState({ settings: collectSettings(), result: null });
});

$("#csvAddButton").addEventListener("click", () => {
  const { items, errors } = SettingsUtils.parseCsvItems($("#csvInput").value);
  for (const item of items) {
    addItem({
      label: item.label || undefined,
      width: item.width,
      depth: item.depth,
      height: item.height,
      quantity: item.quantity,
      allowRotation: item.allowRotation
    });
  }
  if (items.length) invalidateResult();
  $("#searchStatus").textContent = errors.length
    ? `${items.length}件追加しました。${errors.join("、")}行目は読み取れませんでした。`
    : `${items.length}件追加しました。`;
  if (items.length && !errors.length) $("#csvInput").value = "";
});

let toastTimer = null;
function showToast(text) {
  const toast = $("#toast");
  toast.textContent = text;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 2500);
}

$("#csvCopyButton").addEventListener("click", async () => {
  const items = [...itemList.querySelectorAll(".item-row")].map(row => ({
    label: $(".item-label", row).value,
    width: $(".item-width", row).value,
    depth: $(".item-depth", row).value,
    height: $(".item-height", row).value,
    quantity: $(".item-quantity", row).value,
    allowRotation: $(".item-rotation", row).checked
  }));
  const csv = SettingsUtils.formatCsvItems(items);
  try {
    await navigator.clipboard.writeText(csv);
    showToast("CSVをコピーしました");
  } catch {
    $("#csvInput").value = csv;
    showToast("コピーできませんでした");
  }
});

$("#shareButton").addEventListener("click", async () => {
  const encoded = SettingsUtils.encodeSettings(collectSettings());
  const url = `${location.href.split(/[?#]/)[0]}?s=${encoded}`;
  if (url.length > 8000) {
    showToast("設定が大きすぎてリンクにできません");
    return;
  }
  try {
    await navigator.clipboard.writeText(url);
    showToast("リンクをコピーしました");
  } catch {
    $("#searchStatus").textContent = url;
  }
});
