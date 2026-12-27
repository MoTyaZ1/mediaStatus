import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

const Meter = runInNewContext(readFileSync(new URL("../MediaStatus/meter.js",import.meta.url),"utf8") + "\nMediaMeter");

test("Tracks a pending request and forgets cancellation", () => {
  const meter = new Meter(0);
  meter.start(7, 100);
  assert.equal(meter.snapshot(8300,0).waiting,8200);
  meter.finish(7,8400);
  assert.equal(meter.snapshot(8500,0).waiting,0);
  assert.equal(meter.snapshot(8500,0).rate,0);
});

test("Does not count server wait time as download time", () => {
  const meter = new Meter(0);
  meter.start(11,10);
  meter.headers(11,5100,false);
  meter.bytes(11,25000,5100);
  meter.bytes(11,150000,5600);
  meter.bytes(11,150000,6100);
  const state = meter.snapshot(6100,0);
  assert.equal(state.rate,300000);
  assert.equal(state.waiting,0);
  assert.equal(state.streaming,true);
});

test("Parallel segments add up once even if they have Content-Length", () => {
  const meter = new Meter(0);
  for (const id of ["audio","video"]) {
    meter.start(id,0);
    meter.headers(id,100,false);
  }
  meter.bytes("audio",50000,600);
  meter.bytes("video",950000,600);
  meter.finish("video",650,950000);
  meter.finish("audio",660,50000);
  assert.equal(meter.snapshot(700,0).rate,2000000);
  assert.equal(meter.snapshot(700,680).rate,0);
  assert.equal(meter.snapshot(1800,0).rate,0);
  assert.equal(meter.snapshot(1800,0).streaming,false);
});

test("Cache hits and empty responses are ignored", () => {
  const meter = new Meter(0);
  meter.start(1,10);
  meter.headers(1,20,true);
  meter.bytes(1,1234567,80);
  meter.finish(1,130,1234567);
  assert.equal(meter.snapshot(160,0).rate,0);
  assert.equal(meter.active.size,0);
});

test("An unmeasured stream cannot be diagnosed as stalled", () => {
  const meter = new Meter(0);
  meter.start(1,0);
  meter.headers(1,500,false);
  assert.equal(meter.snapshot(9000,0).silence,0);
  meter.active.get(1).measured = true;
  assert.equal(meter.snapshot(9000,0).silence,8500);
  meter.bytes(1,1000,9100);
  assert.equal(meter.snapshot(9200,0).silence,100);
});

test("Falls back to the size of an unobserved, completed response", () => {
  const meter = new Meter(0);
  meter.start(1,0);
  meter.headers(1,250,false);
  meter.finish(1,750,500000);
  assert.equal(meter.snapshot(800,0).rate,1000000);
});
