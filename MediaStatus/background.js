"use strict";

const frames = new Map();
const requests = new Map();
const scope = {
  urls: ["https://*.googlevideo.com/videoplayback*", "https://*.youtube.com/videoplayback*"],
  types: ["xmlhttprequest", "media", "other"]
};

function frame(tabId, frameId, now) {
  const key = tabId + "/" + frameId;
  if (!frames.has(key)) frames.set(key, new MediaMeter(now));
  return frames.get(key);
}

function disconnect(filter) {
  try { filter.disconnect(); } catch { /* already stopped or cancelled by the player */ }
}

// Monitor only during startup, seeks, rebuffering and explicit status checks.
// Forward every chunk synchronously, unchanged. No media or URLs are retained.
function measure(id, meter) {
  let filter;
  try {
    filter = browser.webRequest.filterResponseData(id);
    const req = meter.active.get(id);
    req.measured = true;
    filter.ondata = event => {
      const length = event.data.byteLength;
      try {
        filter.write(event.data);
      } catch {
        disconnect(filter);
        return;
      }
      const now = performance.now();
      if (now > meter.watchUntil || !meter.active.has(id)) {
        req.measured = false;
        disconnect(filter);
        return;
      }
      meter.bytes(id, length, now);
    };
    filter.onstop = () => {
      try { filter.close(); } catch { disconnect(filter); }
    };
    filter.onerror = () => meter.finish(id, performance.now());
  } catch {
    if (meter.active.has(id)) meter.active.get(id).measured = false;
    if (filter) disconnect(filter);
    // Browser may not offer a stream for this request. Keep header timing.
  }
}

browser.webRequest.onBeforeRequest.addListener(d => {
  if (d.tabId < 0 || d.frameId < 0 || d.method === "OPTIONS") return;
  const now = performance.now();
  const meter = frame(d.tabId, d.frameId, now);
  meter.start(d.requestId, now);
  requests.set(d.requestId, meter);
  if (now < meter.watchUntil) measure(d.requestId, meter);
}, scope, ["blocking"]);

browser.webRequest.onResponseStarted.addListener(d => {
  const failed = d.fromCache || d.statusCode < 200 || d.statusCode >= 300;
  requests.get(d.requestId)?.headers(d.requestId, performance.now(), failed);
}, scope);

function finish(d, size = 0) {
  requests.get(d.requestId)?.finish(d.requestId, performance.now(), size);
  requests.delete(d.requestId);
}
browser.webRequest.onCompleted.addListener(d => {
  const length = d.responseHeaders?.find(h => h.name.toLowerCase() === "content-length");
  finish(d, d.fromCache ? 0 : Number(length?.value) || 0);
}, scope, ["responseHeaders"]);
browser.webRequest.onBeforeRedirect.addListener(d => finish(d), scope);
browser.webRequest.onErrorOccurred.addListener(d => finish(d), scope);

browser.runtime.onMessage.addListener((message, sender) => {
  if (message?.type !== "media-status" || !sender.tab) return;
  const now = performance.now();
  const meter = frame(sender.tab.id, sender.frameId ?? 0, now);
  meter.watchUntil = now + 1800;
  meter.changed = now;
  const since = now - Math.max(0, message.age || 0);
  return Promise.resolve(meter.snapshot(now, since));
});

function forget(key, meter) {
  frames.delete(key);
  for (const id of meter.active.keys()) requests.delete(id);
  meter.active.clear();
}

browser.tabs.onRemoved.addListener(tabId => {
  for (const [key, meter] of frames) {
    if (key.startsWith(tabId + "/")) forget(key, meter);
  }
});
setInterval(() => {
  const now = performance.now();
  for (const [key, meter] of frames) {
    if (now - meter.changed > 120000 && !meter.active.size) forget(key, meter);
  }
}, 60000);

browser.browserAction.onClicked.addListener(async tab => {
  try {
    await browser.tabs.executeScript(tab.id, { file: "player.js" });
    await browser.tabs.executeScript(tab.id, { file: "extension.js" });
    await browser.tabs.sendMessage(tab.id, { type: "show-status" }, { frameId: 0 });
  } catch {
    // Internal pages and the browser add-on store do not allow content scripts.
    await browser.browserAction.setBadgeText({ tabId: tab.id, text: "–" }).catch(() => {});
    setTimeout(() => browser.browserAction.setBadgeText({ tabId: tab.id, text: "" }).catch(() => {}), 2500);
  }
});
