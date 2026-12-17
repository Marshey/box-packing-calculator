(function (global) {
  "use strict";

  const DEFAULT_PRESETS = [
    { name: "60サイズ", width: 300, depth: 200, height: 200 },
    { name: "80サイズ", width: 340, depth: 250, height: 220 },
    { name: "100サイズ", width: 380, depth: 300, height: 320 },
    { name: "120サイズ", width: 450, depth: 350, height: 320 },
    { name: "140サイズ", width: 520, depth: 400, height: 380 }
  ];

  function shiftDecimalText(text, places) {
    const m = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(String(text).trim());
    if (!m || (m[2] === "" && !m[3])) return String(text);
    let digits = (m[2] + (m[3] || "")).replace(/^0+(?=\d)/, "");
    let exp = -(m[3] || "").length + places;
    if (exp >= 0) return m[1] + digits + "0".repeat(exp);
    const point = digits.length + exp;
    if (point > 0) {
      return m[1] + digits.slice(0, point) + "." + digits.slice(point);
    }
    return m[1] + "0." + "0".repeat(-point) + digits;
  }

  function toMmText(text, unit) {
    return unit === "cm" ? shiftDecimalText(text, 1) : String(text).trim();
  }
  function fromMmText(text, unit) {
    return unit === "cm" ? shiftDecimalText(text, -1) : String(text).trim();
  }
  function toMm(value, unit) {
    return unit === "cm" ? Number(value) * 10 : Number(value);
  }
  function fromMm(value, unit) {
    return unit === "cm" ? Number(value) / 10 : Number(value);
  }

  function parseCsvItems(text) {
    const items = [];
    const errors = [];
    const lines = String(text).split(/\r?\n/);
    lines.forEach((line, index) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      const cells = [];
      let cell = "", quoted = false;
      for (let i = 0; i < trimmed.length; i++) {
        const ch = trimmed[i];
        if (quoted) {
          if (ch === '"' && trimmed[i + 1] === '"') { cell += '"'; i++; }
          else if (ch === '"') quoted = false;
          else cell += ch;
        } else if (ch === '"' && cell === "") quoted = true;
        else if (ch === "," || ch === "\t") { cells.push(cell.trim()); cell = ""; }
        else cell += ch;
      }
      cells.push(cell.trim());
      if (index === 0 && /幅|width/i.test(trimmed) &&
          Number.isNaN(Number(cells[1]))) return;
      let label = "";
      let rest = cells;
      if (cells.length >= 4 && Number.isNaN(Number(cells[0]))) {
        label = cells[0];
        rest = cells.slice(1);
      }
      const [width, depth, height] = rest.slice(0, 3).map(Number);
      const quantity = rest.length > 3 && rest[3] !== ""
        ? Number(rest[3]) : 1;
      let allowRotation = true;
      if (rest.length > 4 && rest[4] !== "") {
        allowRotation = !/^(0|false|no|不可|なし)$/i.test(rest[4]);
      }
      if (![width, depth, height].every(v => Number.isFinite(v) && v > 0) ||
          !Number.isInteger(quantity) || quantity <= 0) {
        errors.push(index + 1);
        return;
      }
      items.push({ label, width, depth, height, quantity, allowRotation });
    });
    return { items, errors };
  }

  function formatCsvItems(items) {
    const esc = v => /[",\t\n]/.test(String(v))
      ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);
    return items.map(it => [
      esc(it.label ?? ""), it.width, it.depth, it.height,
      it.quantity ?? 1, it.allowRotation === false ? "不可" : "可"
    ].join(",")).join("\n");
  }

  function encodeSettings(settings) {
    const bytes = new TextEncoder().encode(JSON.stringify(settings));
    let binary = "";
    for (const b of bytes) binary += String.fromCharCode(b);
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_")
      .replace(/=+$/, "");
  }

  function decodeSettings(text) {
    const base64 = String(text).replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  function normalizePresets(value) {
    if (!Array.isArray(value)) return structuredClone(DEFAULT_PRESETS);
    const presets = value.filter(p => p && typeof p === "object" &&
      [p.width, p.depth, p.height].every(v =>
        Number.isFinite(Number(v)) && Number(v) > 0))
      .map(p => ({
        name: typeof p.name === "string" && p.name
          ? p.name : `${p.width}×${p.depth}×${p.height}`,
        width: Number(p.width), depth: Number(p.depth),
        height: Number(p.height)
      }));
    return presets.length ? presets : structuredClone(DEFAULT_PRESETS);
  }

  const api = {
    DEFAULT_PRESETS, toMmText, fromMmText, toMm, fromMm,
    parseCsvItems, formatCsvItems, encodeSettings, decodeSettings, normalizePresets
  };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  global.SettingsUtils = api;
})(typeof self !== "undefined" ? self : globalThis);
