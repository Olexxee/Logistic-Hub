import test from "node:test";
import assert from "node:assert/strict";
import { buildDirectedGraph, topologicalSort } from "../src/shared/architecture/dependency-graph.js";

test("topological sort places prerequisites before dependants", () => {
  const graph = buildDirectedGraph({
    nodes: [{ id: "booking" }, { id: "geography" }, { id: "pricing" }, { id: "payment" }],
    edges: [
      { from: "geography", to: "booking" },
      { from: "pricing", to: "booking" },
      { from: "booking", to: "payment" },
    ],
  });
  const result = topologicalSort(graph);
  assert.equal(result.acyclic, true);
  assert.deepEqual(result.blockedNodes, []);
  assert.deepEqual(result.cycles, []);
  assert.ok(result.order.indexOf("geography") < result.order.indexOf("booking"));
  assert.ok(result.order.indexOf("pricing") < result.order.indexOf("booking"));
  assert.ok(result.order.indexOf("booking") < result.order.indexOf("payment"));
});

test("sort order is deterministic and duplicate edges are removed", () => {
  const graph = buildDirectedGraph({
    nodes: [{ id: "z" }, { id: "b" }, { id: "a" }],
    edges: [{ from: "a", to: "z" }, { from: "a", to: "z" }],
  });
  assert.equal(graph.edges.length, 1);
  assert.deepEqual(topologicalSort(graph).order, ["a", "b", "z"]);
});

test("cycle detection reports strongly connected components and blocked nodes", () => {
  const graph = buildDirectedGraph({
    nodes: [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "free" }],
    edges: [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "a" }],
  });
  const result = topologicalSort(graph);
  assert.equal(result.acyclic, false);
  assert.deepEqual(result.order, ["free"]);
  assert.deepEqual(result.blockedNodes, ["a", "b", "c"]);
  assert.deepEqual(result.cycles, [["a", "b", "c"]]);
});

test("self-dependency is reported as a cycle", () => {
  const graph = buildDirectedGraph({ nodes: [{ id: "self" }], edges: [{ from: "self", to: "self" }] });
  assert.deepEqual(topologicalSort(graph).cycles, [["self"]]);
});

test("invalid and duplicate graph nodes are rejected", () => {
  assert.throws(() => buildDirectedGraph({ nodes: [{ id: "a" }, { id: "a" }] }), /Duplicate graph node/);
  assert.throws(() => buildDirectedGraph({ nodes: [{ id: "a" }], edges: [{ from: "a", to: "missing" }] }), /unknown node/);
});
