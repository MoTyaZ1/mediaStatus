// Networking adapter for userscript managers. All counters stay in this document.
function createPageMeter() {
  const now = () => performance.now();
  const meter = new MediaMeter(now());
  const xhrHooks = new WeakMap();
  let sequence = 0;
  let timing;
  const appended = [];

  function isPlayback(input) {
    const raw = typeof input === "string" ? input : input?.url ?? input?.href;
    if (typeof raw !== "string" || !raw.includes("videoplayback")) return false;
    const url = new URL(raw, location.href);
    return /^\/videoplayback(?:\/|$)/.test(url.pathname) &&
      /(^|\.)(googlevideo|youtube|youtube-nocookie)\.com$/i.test(url.hostname);
  }

  // Observe calls without replacing their return values, reading ahead,
  // cloning responses or changing the bytes received by the site.
  function observe(target, method, after) {
    if (!target || typeof target[method] !== "function") return;
    try {
      const wrapped = new Proxy(target[method], {
        apply(original, receiver, args) {
          const result = Reflect.apply(original, receiver, args);
          try { after(receiver, args, result); } catch { /* optional measurement */ }
          return result;
        }
      });
      Object.defineProperty(target, method, { configurable: true, writable: true, value: wrapped });
    } catch { /* A locked API can still expose resource timings. */ }
  }

  function trackFetch(promise) {
    const id = ++sequence;
    meter.start(id, now());
    let expiry;
    function finish() {
      clearTimeout(expiry);
      meter.finish(id, now());
    }
    function watchBody(response) {
      if (!response.ok || !response.body) return finish();
      meter.headers(id, now(), false);
      const request = meter.active.get(id);
      if (!request) return;
      // Discard metadata for abandoned responses and readers owned by workers.
      function expireIfIdle() {
        const idle = now() - (request.last ?? request.response);
        if (idle >= 30000) finish();
        else expiry = setTimeout(expireIfIdle, 30000 - idle);
      }
      expiry = setTimeout(expireIfIdle, 30000);
      observe(response, "arrayBuffer", (_, args, body) => {
        body.then(buffer => {
          meter.bytes(id, buffer.byteLength, now());
          finish();
        }).catch(finish);
      });
      observe(response.body, "getReader", (_, args, reader) => {
        observe(reader, "read", (stream, options, pending) => {
          request.measured = true;
          pending.then(chunk => {
            if (chunk.done) finish();
            else meter.bytes(id, chunk.value.byteLength, now());
          }).catch(finish);
        });
        observe(reader, "cancel", finish);
      });
      observe(response.body, "cancel", finish);
    }
    promise.then(watchBody).catch(finish);
  }

  observe(window, "fetch", (_, args, promise) => {
    if (isPlayback(args[0])) trackFetch(promise);
  });

  observe(XMLHttpRequest.prototype, "open", (xhr, args) => {
    xhrHooks.get(xhr)?.();
    if (!isPlayback(args[1])) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    let id;
    let loaded = 0;
    function finish() {
      if (id) meter.finish(id, now());
      controller.abort();
      xhrHooks.delete(xhr);
    }
    xhrHooks.set(xhr, finish);
    xhr.addEventListener("loadstart", () => {
      id = ++sequence;
      meter.start(id, now());
      meter.active.get(id).measured = true;
    }, options);
    xhr.addEventListener("readystatechange", () => {
      if (xhr.readyState === 2) meter.headers(id, now(), xhr.status < 200 || xhr.status >= 300);
    }, options);
    xhr.addEventListener("progress", event => {
      meter.bytes(id, event.loaded - loaded, now());
      loaded = event.loaded;
    }, options);
    xhr.addEventListener("loadend", finish, options);
  });

  if (typeof PerformanceObserver !== "undefined") {
    const resources = new PerformanceObserver(list => {
      for (const e of list.getEntries()) {
        if (!e.transferSize || !e.encodedBodySize || !isPlayback(e.name)) continue;
        const elapsed = e.responseEnd - e.responseStart;
        if (e.responseStart && elapsed >= 40) {
          timing = { end: e.responseEnd, rate: e.encodedBodySize * 1000 / elapsed };
        }
      }
    });
    resources.observe({ type: "resource" });
  }

  // If a worker fetched the segments, the page may see only buffer writes.
  // Keep this estimate separate from measured network bytes.
  observe(window.SourceBuffer?.prototype, "appendBuffer", (_, args) => {
    const time = now();
    const bytes = args[0]?.byteLength;
    if (!bytes) return;
    while (appended.length && time - appended[0].time > 1800) appended.shift();
    const last = appended.at(-1);
    if (last && time - last.time < 60) last.bytes += bytes;
    else appended.push({ time, bytes });
  });

  return async age => {
    const time = now();
    const since = time - age;
    const data = meter.snapshot(time, since);
    if (data.rate) return data;
    if (timing && timing.end >= since && time - timing.end <= 1050) {
      return { ...data, rate: timing.rate };
    }
    const writes = appended.filter(w => w.time >= since && time - w.time < 1800);
    if (writes.length >= 2 && time - writes.at(-1).time < 950) {
      const elapsed = writes.at(-1).time - writes[0].time;
      if (elapsed >= 250) {
        const bytes = writes.slice(1).reduce((sum, w) => sum + w.bytes, 0);
        return { ...data, rate: bytes * 1000 / elapsed, estimated: true };
      }
    }
    return data;
  };
}
