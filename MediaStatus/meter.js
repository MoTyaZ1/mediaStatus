"use strict";

// Samples are per frame. Parallel audio and video count toward the same rate.
class MediaMeter {
  constructor(now) {
    this.active = new Map();
    this.samples = [];
    this.changed = now;
    this.watchUntil = now + 2500;
  }

  start(id, now) {
    this.active.set(id, { start: now, response: null, received: 0, measured: false });
    this.changed = now;
  }

  headers(id, now, cached) {
    const req = this.active.get(id);
    if (!req) return;
    if (cached) this.active.delete(id);
    else req.response = now;
    this.changed = now;
  }

  bytes(id, count, now) {
    const req = this.active.get(id);
    if (!req || count <= 0) return;
    req.response ??= now;
    // Exclude the wait for headers from the transfer rate. When the first
    // block arrives with the headers it serves only as a timing baseline.
    const start = req.last ?? req.response;
    req.last = now;
    req.received += count;
    this.changed = now;
    if (now - start < 1 && !this.samples.length) return;
    const tail = this.samples.at(-1);
    // Aggregate short bursts to avoid retaining an object for every network chunk.
    if (tail && now - tail.first < 80) {
      tail.bytes += count;
      tail.end = now;
      tail.start = Math.min(tail.start, start);
    } else {
      this.samples.push({ start, first: now, end: now, bytes: count });
    }
    this.trim(now);
  }

  finish(id, now, size = 0) {
    const req = this.active.get(id);
    if (!req) return;
    // Unobserved, completed responses can still provide their full Content-Length.
    if (!req.received && size > 0) this.bytes(id, size, now);
    this.active.delete(id);
    this.changed = now;
  }

  trim(now) {
    while (this.samples.length && now - this.samples[0].end > 1600) this.samples.shift();
  }

  snapshot(now, since) {
    this.trim(now);
    let waiting = 0;
    let streaming = false;
    let silence = 0;
    for (const req of this.active.values()) {
      if (req.response === null) waiting = Math.max(waiting, now - req.start);
      else {
        const age = req.measured ? now - (req.last ?? req.response) : 0;
        silence = streaming ? Math.min(silence, age) : age;
        streaming = true;
      }
    }
    const chunks = this.samples.filter(s => s.end >= since);
    const last = chunks.at(-1);
    let rate = 0;
    if (last && now - last.end <= 1050) {
      const elapsed = last.end - Math.min(...chunks.map(s => s.start));
      if (elapsed >= 40) rate = Math.round(chunks.reduce((n, s) => n + s.bytes, 0) * 1000 / elapsed);
    }
    return { rate, waiting, streaming, silence };
  }
}
