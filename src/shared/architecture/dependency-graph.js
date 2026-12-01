const compare = (a, b) => a.localeCompare(b);

export function buildDirectedGraph({ nodes = [], edges = [] } = {}) {
  const nodeIds = new Set();
  for (const node of nodes) {
    if (!node || typeof node.id !== "string" || !node.id.trim()) {
      throw new TypeError("Every graph node must have a non-empty string id.");
    }
    if (nodeIds.has(node.id)) throw new Error(`Duplicate graph node: ${node.id}`);
    nodeIds.add(node.id);
  }

  const edgeKeys = new Set();
  const normalizedEdges = [];
  for (const edge of edges) {
    if (!edge || !nodeIds.has(edge.from) || !nodeIds.has(edge.to)) {
      throw new Error(`Graph edge references an unknown node: ${edge?.from} -> ${edge?.to}`);
    }
    const key = `${edge.from}\u0000${edge.to}`;
    if (edgeKeys.has(key)) continue;
    edgeKeys.add(key);
    normalizedEdges.push({ from: edge.from, to: edge.to });
  }

  return {
    nodes: [...nodes].map(node => ({ ...node })).sort((a, b) => compare(a.id, b.id)),
    edges: normalizedEdges.sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to)),
  };
}

function createMinHeap(values = []) {
  const heap = [];
  const push = value => {
    heap.push(value);
    let index = heap.length - 1;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (compare(heap[parent], heap[index]) <= 0) break;
      [heap[parent], heap[index]] = [heap[index], heap[parent]];
      index = parent;
    }
  };
  const pop = () => {
    if (!heap.length) return undefined;
    const first = heap[0];
    const last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let index = 0;
      while (true) {
        const left = index * 2 + 1;
        const right = left + 1;
        let smallest = index;
        if (left < heap.length && compare(heap[left], heap[smallest]) < 0) smallest = left;
        if (right < heap.length && compare(heap[right], heap[smallest]) < 0) smallest = right;
        if (smallest === index) break;
        [heap[index], heap[smallest]] = [heap[smallest], heap[index]];
        index = smallest;
      }
    }
    return first;
  };
  for (const value of values) push(value);
  return { push, pop, get size() { return heap.length; } };
}

function stronglyConnectedComponents(nodeIds, adjacency) {
  let nextIndex = 0;
  const indexes = new Map();
  const lowLinks = new Map();
  const stack = [];
  const onStack = new Set();
  const components = [];

  function visit(nodeId) {
    indexes.set(nodeId, nextIndex);
    lowLinks.set(nodeId, nextIndex);
    nextIndex += 1;
    stack.push(nodeId);
    onStack.add(nodeId);

    for (const next of adjacency.get(nodeId) ?? []) {
      if (!indexes.has(next)) {
        visit(next);
        lowLinks.set(nodeId, Math.min(lowLinks.get(nodeId), lowLinks.get(next)));
      } else if (onStack.has(next)) {
        lowLinks.set(nodeId, Math.min(lowLinks.get(nodeId), indexes.get(next)));
      }
    }

    if (lowLinks.get(nodeId) === indexes.get(nodeId)) {
      const component = [];
      let member;
      do {
        member = stack.pop();
        onStack.delete(member);
        component.push(member);
      } while (member !== nodeId);
      components.push(component.sort(compare));
    }
  }

  for (const nodeId of [...nodeIds].sort(compare)) {
    if (!indexes.has(nodeId)) visit(nodeId);
  }
  return components;
}

/**
 * Kahn's algorithm. Edges must point dependency -> dependent, so the result
 * places prerequisites before the nodes that consume them.
 */
export function topologicalSort(graph) {
  const ids = graph.nodes.map(node => node.id);
  const adjacency = new Map(ids.map(id => [id, []]));
  const indegree = new Map(ids.map(id => [id, 0]));

  for (const edge of graph.edges) {
    adjacency.get(edge.from).push(edge.to);
    indegree.set(edge.to, indegree.get(edge.to) + 1);
  }
  for (const targets of adjacency.values()) targets.sort(compare);

  const ready = createMinHeap(ids.filter(id => indegree.get(id) === 0));
  const order = [];
  while (ready.size) {
    const nodeId = ready.pop();
    order.push(nodeId);
    for (const dependent of adjacency.get(nodeId)) {
      indegree.set(dependent, indegree.get(dependent) - 1);
      if (indegree.get(dependent) === 0) ready.push(dependent);
    }
  }

  const blockedNodes = ids.filter(id => indegree.get(id) > 0).sort(compare);
  const blockedSet = new Set(blockedNodes);
  const residualAdjacency = new Map(blockedNodes.map(id => [
    id,
    (adjacency.get(id) ?? []).filter(next => blockedSet.has(next)),
  ]));
  const cycles = stronglyConnectedComponents(blockedNodes, residualAdjacency)
    .filter(component => component.length > 1 ||
      (residualAdjacency.get(component[0]) ?? []).includes(component[0]));

  return {
    acyclic: blockedNodes.length === 0,
    order,
    blockedNodes,
    cycles,
  };
}
