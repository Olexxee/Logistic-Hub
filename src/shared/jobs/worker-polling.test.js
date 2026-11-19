import test from "node:test";
import assert from "node:assert/strict";
import { computeWorkerPollDelayMs } from "./worker-polling.js";

const defaults = {
  activeIntervalMs: 1_000,
  idleIntervalMs: 30_000,
  maxFailureDelayMs: 30_000,
  consecutiveFailures: 0,
};

test("uses the active interval when a poll finds work", () => {
  assert.equal(computeWorkerPollDelayMs({ ...defaults, hasWork: true }), 1_000);
});

test("backs off to the idle interval when a poll finds no work", () => {
  assert.equal(computeWorkerPollDelayMs({ ...defaults, hasWork: false }), 30_000);
});

test("backs off failed polls exponentially without exceeding the cap", () => {
  assert.equal(computeWorkerPollDelayMs({ ...defaults, hasWork: false, consecutiveFailures: 1 }), 2_000);
  assert.equal(computeWorkerPollDelayMs({ ...defaults, hasWork: false, consecutiveFailures: 4 }), 16_000);
  assert.equal(computeWorkerPollDelayMs({ ...defaults, hasWork: false, consecutiveFailures: 8 }), 30_000);
});

test("failure backoff takes precedence over whether the previous poll found work", () => {
  assert.equal(computeWorkerPollDelayMs({ ...defaults, hasWork: true, consecutiveFailures: 2 }), 4_000);
});

test("supports workers with a longer idle interval", () => {
  assert.equal(computeWorkerPollDelayMs({
    ...defaults,
    hasWork: false,
    idleIntervalMs: 60_000,
  }), 60_000);
});
