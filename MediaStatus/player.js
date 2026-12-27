function mountMediaStatus(adapter) {
  "use strict";
  const { query, onRequest } = adapter;
  if (globalThis.__mediaStatusInstalled) return;
  globalThis.__mediaStatusInstalled = true;

  const youtube = /(^|\.)(youtube|youtube-nocookie)\.com$/.test(location.hostname);
  const music = location.hostname === "music.youtube.com";
  const delay = 380;
  const now = () => performance.now();
  let current = null;
  let timer = 0;
  let resource = null;
  let observer;
  let host;
  let text;
  let detail;
  let box;
  const observed = new WeakSet();
  const musicSpinner = "ytmusic-player-bar #buffering-spinner";
  const playerSelector = ".html5-video-player, #movie_player";
  const previewSelector = "ytd-video-preview, ytd-moving-thumbnail-renderer, #inline-preview-player";

  // On sites enabled via the toolbar, use only timings exposed by the browser.
  // Cache hits and cross-origin responses with hidden sizes do not count.
  if (!youtube && typeof PerformanceObserver !== "undefined") {
    observer = new PerformanceObserver(list => {
      for (const e of list.getEntries()) {
        if (!e.transferSize || !e.encodedBodySize || e.duration < 40) continue;
        if (!["audio", "video"].includes(e.initiatorType) &&
            !/\.(m4s|mp4|webm|aac|ogg|mp3|ts|m4a)(?:[?#]|$)/i.test(e.name)) continue;
        resource = { end: e.responseEnd, rate: e.encodedBodySize * 1000 / e.duration };
      }
    });
    observer.observe({ type: "resource" });
  }

  function build() {
    host = document.createElement("div");
    host.id = "media-load-status";
    host.style.cssText = "all:initial!important;position:fixed!important;z-index:2147483647!important;" +
      "display:block!important;pointer-events:none!important;transform:translateX(-50%)!important;" +
      "width:max-content!important;max-width:min(360px,96vw)!important;direction:ltr!important;";
    const root = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = `
      .box {
        --size: 15px;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 2px;
        max-width: inherit;
        text-align: center;
        user-select: none;
        color: #fff;
        font: 500 var(--size)/1.3 Roboto, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
        font-variant-numeric: tabular-nums;
        text-shadow: 0 1px 6px #000b, 0 1px 3px #000b, 0 0 1px #0007;
        animation: appear 125ms ease-out;
      }
      .box::after {
        content: "";
        position: absolute;
        inset: -18px -28px;
        z-index: -1;
        background: radial-gradient(ellipse, #0004, transparent 72%);
      }
      .extra { font-size: calc(var(--size) - 2px); font-weight: 400; color: #ffffffc0 }
      .extra:empty { display: none }
      .wide { --size: 18px }
      .small { --size: 13px }
      .bar { --size: 12px; white-space: nowrap; gap: 0 }
      /* Only players without a native spinner need a loading circle. */
      .fallback::before {
        content: "";
        width: var(--diameter);
        height: var(--diameter);
        margin-bottom: 10px;
        box-sizing: border-box;
        border: max(3px, calc(var(--diameter) * .075)) solid #ffffff38;
        border-top-color: #fff;
        border-right-color: #fff;
        border-radius: 50%;
        filter: drop-shadow(0 1px 3px #0007);
        animation: spin .9s linear infinite;
      }
      @keyframes spin { to { transform: rotate(1turn) } }
      @keyframes appear { from { opacity: 0 } }
      @media (prefers-reduced-motion: reduce) { .box, .fallback::before { animation: none } }
    `;
    box = document.createElement("div");
    box.className = "box";
    box.setAttribute("role", "status");
    box.setAttribute("lang", "ru");
    text = document.createElement("span");
    text.className = "label";
    detail = document.createElement("span");
    detail.className = "extra";
    detail.setAttribute("aria-live", "off");
    box.append(text, detail);
    root.append(style, box);
  }

  function show(label, extra = "") {
    if (!host) build();
    if (current.ring?.id === "buffering-spinner") {
      // Only a single short line fits between the small circle and the bottom edge.
      if (extra.endsWith("Б/с") || extra.startsWith("Ждём ответа")) label = extra;
      else if (label.startsWith("Подключаемся")) label = "Подключаемся…";
      else if (label.endsWith("не отвечает")) label = "Нет ответа";
      extra = "";
    }
    if (text.textContent !== label) text.textContent = label;
    if (detail.textContent !== extra) detail.textContent = extra;
    position();
  }

  function visibleRing(ring) {
    if (!ring?.isConnected || !ring.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false;
    const r = ring.getBoundingClientRect();
    return r.width > 0 && r.right > 0 && r.left < innerWidth &&
      r.top + Math.max(r.width, r.height) > 0 && r.top < innerHeight;
  }

  function position() {
    if (!current || !host) return;
    const { media, ring, manual } = current;
    const full = document.fullscreenElement;
    const parent = full || document.documentElement;
    const rect = media?.getBoundingClientRect();
    let x = innerWidth / 2;
    let y;
    let width = innerWidth;
    const classes = ["box"];
    if (ring) {
      if (!visibleRing(ring)) return stop();
      // The .ytp-spinner wrapper can have zero height. Its rotating child
      // changes its bounding box every frame, so use the stationary wrapper.
      const r = ring.getBoundingClientRect();
      const player = ring.closest(playerSelector)?.getBoundingClientRect();
      x = r.left + r.width / 2;
      if (ring.id === "buffering-spinner") {
        classes.push("bar");
        y = r.bottom + 3;
      } else {
        const small = player && (player.height < 270 || player.width < 380);
        if (small) classes.push("small");
        else if (full || player?.height >= 730) classes.push("wide");
        width = player?.width || width;
        y = r.top + Math.max(r.height, r.width) + (small ? 6 : 12);
      }
    } else {
      const bar = music && !full && document.querySelector("ytmusic-player-bar");
      const video = !bar && rect?.width >= 120 && rect.height >= 90;
      const diameter = video ? Math.round(Math.min(56, rect.height * 0.15)) : 32;
      if (!manual) {
        classes.push("fallback");
        box.style.setProperty("--diameter", diameter + "px");
      }
      if (video) {
        if (rect.bottom < 0 || rect.top > innerHeight || rect.right < 0 || rect.left > innerWidth) {
          host.remove();
          return;
        }
        width = rect.width;
        if (rect.height < 270 || width < 380) classes.push("small");
        else if (full) classes.push("wide");
        x = rect.left + rect.width / 2;
        y = rect.top + rect.height / 2 - (manual ? 20 : diameter / 2);
      } else {
        const control = bar || (media?.tagName === "AUDIO" && rect.height ? media : null);
        const area = control?.getBoundingClientRect();
        if (area?.width) x = area.left + area.width / 2;
        y = (area?.top || innerHeight - 60) - (manual ? 56 : 102);
      }
    }
    const names = classes.join(" ");
    if (box.className !== names) box.className = names;
    if (host.parentNode !== parent) parent.append(host);
    const maxWidth = Math.max(80, Math.min(360, width - 18, innerWidth - 10));
    host.style.setProperty("max-width", maxWidth + "px", "important");
    const pad = host.offsetWidth / 2 + 4;
    x = Math.max(pad, Math.min(x, innerWidth - pad));
    y = Math.max(2, Math.min(y, innerHeight - host.offsetHeight - 2));
    host.style.setProperty("left", x + "px", "important");
    host.style.setProperty("top", y + "px", "important");
  }

  function rateLabel(value) {
    const units = ["Б/с", "КБ/с", "МБ/с", "ГБ/с"];
    let i = 0;
    while (value >= 1000 && i < units.length - 1) { value /= 1000; i++; }
    return value.toLocaleString("ru-RU", { maximumFractionDigits: i && value < 100 ? 1 : 0 }) + " " + units[i];
  }

  function bufferLabel(media) {
    if (!media) return "";
    const ranges = media.buffered;
    const point = media.currentTime;
    for (let i = 0; i < ranges.length; ++i) {
      if (ranges.start(i) <= point && ranges.end(i) >= point) {
        return "Буфер " + Math.floor(ranges.end(i) - point) + " с";
      }
    }
    return "";
  }

  function stop() {
    current = null;
    clearTimeout(timer);
    host?.remove();
    window.removeEventListener("scroll", position, true);
    window.removeEventListener("resize", position);
    document.removeEventListener("fullscreenchange", position);
  }

  function present(state, data, age) {
    const { media, manual, ring } = state;
    const seconds = Math.floor(age / 1000);
    const extra = manual ? bufferLabel(media) : seconds ? seconds + " сек" : "";
    const audio = media?.tagName === "AUDIO" || (music && !ring?.matches(".ytp-spinner"));
    const loading = audio ? "Загружаем аудио" : "Загружаем видео";
    if (!media && !ring) return show("Индикатор включён", "На этой странице");
    if (data.rate > 0) return show(loading, (data.estimated ? "≈ " : "") + rateLabel(data.rate));
    if (data.streaming) {
      if (data.silence >= 8000) return show("Данные не поступают", extra);
      return show(loading, extra);
    }
    if (data.waiting > 0) {
      const elapsed = Math.floor(data.waiting / 1000);
      if (elapsed >= 8) return show(audio ? "Сервер аудио не отвечает" : "Сервер видео не отвечает", elapsed + " сек");
      return show(audio ? "Подключаемся к серверу аудио" : "Подключаемся к серверу видео",
        elapsed ? "Ждём ответа · " + elapsed + " сек" : "");
    }
    if (manual && (media.paused || media.readyState >= 3)) {
      return show(media.paused ? "Пауза" : "Воспроизведение", extra);
    }
    if (age >= 8000) return show("Долгая буферизация", extra);
    return show(loading, extra);
  }

  async function update() {
    const state = current;
    if (!state) return;
    const { media, manual, start, ring } = state;
    const age = now() - start;
    if (ring) {
      if (!visibleRing(ring)) return stop();
    } else if ((manual && age >= (media ? 5500 : 2400)) ||
        (media && (!media.isConnected || (!manual && !waiting(media))))) return stop();
    let data = {};
    if (youtube) {
      try {
        data = await query(manual ? 1800 : age + 100) || {};
      } catch {
        if (current === state) stop();
        return;
      }
    } else if (resource && now() - resource.end < 1200 && (manual || resource.end >= start)) {
      data = resource;
    }
    if (current !== state) return;
    if (ring || manual || age >= delay) present(state, data, age);
    if (current === state) timer = setTimeout(update, age < delay && !manual && !ring ? delay - age + 5 : 275);
  }

  function begin(media, manual = false, ring = null) {
    if (current?.ring && !ring && visibleRing(current.ring)) return;
    if (!manual && current && current.media === media && !current.manual && current.ring === ring) return;
    stop();
    current = { media, manual, ring, start: now() };
    window.addEventListener("scroll", position, { capture: true, passive: true });
    window.addEventListener("resize", position);
    document.addEventListener("fullscreenchange", position);
    update();
  }

  function waiting(media) {
    return !media.paused && !media.ended && !media.error && (media.readyState < 3 || media.seeking);
  }

  function candidate(media) {
    if (!media.isConnected || media.ended || media.error) return false;
    if (music) return true;
    if (youtube && media.closest(previewSelector)) return false;
    if (media.tagName === "AUDIO") return !media.muted;
    const r = media.getBoundingClientRect();
    return r.width >= 120 && r.height >= 90 && r.bottom > 0 && r.top < innerHeight;
  }

  // YouTube can show its spinner before <video> fires waiting, or while a
  // paused seek is being resolved. Treat the spinner itself as authoritative.
  function watchPlayer(root) {
    if (!root || observed.has(root) || root.closest(previewSelector)) return;
    observed.add(root);
    const bar = root.matches("ytmusic-player-bar");
    const attrs = { attributes: true, attributeFilter: ["style", "class", "hidden", "active"] };
    let ring;
    let frame;
    function sync() {
      frame = 0;
      if (!root.isConnected) {
        if (ring && current?.ring === ring) stop();
        return;
      }
      const next = root.querySelector(bar ? "#buffering-spinner" : ".ytp-spinner");
      if (next !== ring) {
        if (ring && current?.ring === ring) stop();
        observer.disconnect();
        resize.disconnect();
        ring = next;
        observer.observe(root, { ...attrs, childList: true });
        if (ring) {
          observer.observe(ring, attrs);
          if (bar && ring.parentElement !== root) observer.observe(ring.parentElement, attrs);
          resize.observe(ring);
        }
      }
      if (!ring) return;
      if (!visibleRing(ring)) {
        if (current?.ring === ring) stop();
        return;
      }
      if (bar && current?.ring?.matches(".ytp-spinner") && visibleRing(current.ring)) return;
      const media = bar ? document.querySelector("#movie_player video, audio") : root.querySelector("video, audio");
      if (current?.ring !== ring) begin(media, false, ring);
      else position();
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(sync);
    }
    const observer = new MutationObserver(schedule);
    const resize = new ResizeObserver(schedule);
    observer.observe(root, { ...attrs, childList: true });
    sync();
  }

  function findPlayers() {
    document.querySelectorAll(playerSelector).forEach(watchPlayer);
    if (music) watchPlayer(document.querySelector("ytmusic-player-bar"));
  }

  function onMedia(event) {
    const media = event.target;
    if (!(media instanceof HTMLMediaElement)) return;
    const player = youtube && media.closest(playerSelector);
    if (player) watchPlayer(player);
    if (music) watchPlayer(document.querySelector("ytmusic-player-bar"));
    const same = current?.media === media;
    switch (event.type) {
      case "loadstart":
        if (youtube && candidate(media)) {
          query(0).catch(() => {});
        }
        break;
      case "play": case "waiting": case "seeking": case "stalled":
        if (player && player.querySelector(".ytp-spinner") && (!music || document.querySelector(musicSpinner))) {
          // Warm up the meter, but do not draw a second spinner or show a
          // message for a seek that YouTube can satisfy from its buffer.
          if (waiting(media) && candidate(media)) {
            query(0).catch(() => {});
          }
          return;
        }
        if (waiting(media) && candidate(media)) begin(media);
        break;
      case "canplay": case "seeked":
        if (same && !current.ring && !current.manual && !waiting(media)) stop();
        break;
      case "playing": case "pause":
        if (same && !current.ring && !current.manual) stop();
        break;
      default:
        if (same) stop();
    }
  }

  if (youtube) {
    findPlayers();
    for (const type of ["DOMContentLoaded", "yt-navigate-finish", "yt-player-updated", "yt-page-data-updated"]) {
      document.addEventListener(type, findPlayers, true);
    }
    window.addEventListener("pageshow", findPlayers);
  }

  for (const type of ["loadstart", "play", "waiting", "seeking", "stalled", "canplay", "seeked",
                      "playing", "pause", "ended", "emptied", "error", "abort"]) {
    document.addEventListener(type, onMedia, true);
  }
  window.addEventListener("pagehide", stop);
  onRequest?.(() => {
    const available = [...document.querySelectorAll("video,audio")].filter(candidate);
    const media = available.find(m => !m.paused) ?? available[0];
    if (media && waiting(media) && !media.closest(playerSelector)?.querySelector(".ytp-spinner")) begin(media);
    else begin(media, true);
  });

  // Also cover an existing tab when the temporary extension is loaded.
  for (const media of document.querySelectorAll("video,audio")) {
    if (waiting(media) && candidate(media)) { onMedia({ type: "waiting", target: media }); break; }
  }
}
