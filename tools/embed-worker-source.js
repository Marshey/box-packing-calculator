// exact-worker-source.js を生成する。ソルバ変更後に再実行すること。
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const solver = fs.readFileSync(path.join(root, "exact-solver.js"), "utf8");
const worker = fs.readFileSync(path.join(root, "exact-worker.js"), "utf8")
  .replace(/^importScripts\("exact-solver\.js"\);\n/m, "");
const source = solver + "\n" + worker;
const out =
  "/* 自動生成ファイル。編集しないこと。" +
  "生成: node tools/embed-worker-source.js */\n" +
  "window.EXACT_WORKER_SOURCE = " + JSON.stringify(source) + ";\n";
fs.writeFileSync(path.join(root, "exact-worker-source.js"), out);
console.log("wrote exact-worker-source.js", out.length, "bytes");
