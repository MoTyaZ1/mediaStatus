import { readFileSync, writeFileSync } from "node:fs";

const read = file => readFileSync(new URL(file, import.meta.url), "utf8").trim();
const manifest = JSON.parse(read("../MediaStatus/manifest.json"));
const matches = manifest.content_scripts[0].matches.map(url => "// @match        " + url);
const output = [
  "// ==UserScript==",
  "// @name         Статус загрузки плеера · YouTube и Music",
  "// @namespace    media-status.local",
  "// @version      " + manifest.version,
  "// @description  Показывает скорость и время ожидания под кружком загрузки YouTube и YouTube Music.",
  ...matches,
  "// @run-at       document-start",
  "// @grant        none",
  "// @sandbox      raw",
  "// @inject-into  auto",
  "// @updateURL    none",
  "// @downloadURL  none",
  "// ==/UserScript==",
  "",
  "(() => {",
  '  "use strict";',
  "  if (globalThis.__mediaStatusInstalled) return;",
  "",
  read("../MediaStatus/meter.js").replace(/^"use strict";\s*/, ""),
  "",
  read("./page-meter.js"),
  "",
  read("../MediaStatus/player.js"),
  "",
  "  mountMediaStatus({ query: createPageMeter() });",
  "})();",
  ""
].join("\n");
writeFileSync(new URL("../MediaStatus.user.js", import.meta.url), output);
console.log("MediaStatus.user.js", manifest.version);
