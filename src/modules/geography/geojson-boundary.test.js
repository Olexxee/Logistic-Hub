import test from "node:test";
import assert from "node:assert/strict";
import { validateServiceZoneBoundary } from "./geojson-boundary.js";

const square = [[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]];
const polygon = (coordinates = [square]) => ({ type: "Polygon", coordinates });

test("accepts a valid Polygon", () => {
  assert.equal(validateServiceZoneBoundary(polygon()).valid, true);
});

test("accepts a valid MultiPolygon", () => {
  const result = validateServiceZoneBoundary({
    type: "MultiPolygon",
    coordinates: [[square], [[[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]]]],
  });
  assert.equal(result.valid, true);
});

test("rejects Feature wrappers and unsupported geometry types", () => {
  assert.equal(validateServiceZoneBoundary({ type: "Feature", geometry: polygon() }).valid, false);
  assert.equal(validateServiceZoneBoundary({ type: "Point", coordinates: [0, 0] }).valid, false);
});

test("rejects invalid coordinate order, ranges and non-finite values", () => {
  assert.equal(validateServiceZoneBoundary(polygon([[[181, 0], [2, 0], [2, 2], [0, 2], [181, 0]]])).valid, false);
  assert.equal(validateServiceZoneBoundary(polygon([[[0, 91], [2, 0], [2, 2], [0, 2], [0, 91]]])).valid, false);
  assert.equal(validateServiceZoneBoundary(polygon([[[0, 0], [2, 0], [2, 2], [0, NaN], [0, 0]]])).valid, false);
});

test("rejects unclosed, undersized and duplicate-point rings", () => {
  assert.equal(validateServiceZoneBoundary(polygon([square.slice(0, -1)])).valid, false);
  assert.equal(validateServiceZoneBoundary(polygon([[[0, 0], [1, 0], [0, 0]]])).valid, false);
  assert.equal(validateServiceZoneBoundary(polygon([[[0, 0], [2, 0], [2, 0], [0, 2], [0, 0]]])).valid, false);
});

test("rejects zero-area and self-intersecting rings", () => {
  assert.equal(validateServiceZoneBoundary(polygon([[[0, 0], [1, 1], [2, 2], [0, 0]]])).valid, false);
  assert.equal(validateServiceZoneBoundary(polygon([[[0, 0], [2, 2], [0, 2], [2, 0], [0, 0]]])).valid, false);
});

test("accepts a valid interior hole and requires holes to be strictly inside", () => {
  const holeInside = [[0.5, 0.5], [1.5, 0.5], [1.5, 1.5], [0.5, 1.5], [0.5, 0.5]];
  const holeOutside = [[3, 3], [4, 3], [4, 4], [3, 4], [3, 3]];
  assert.equal(validateServiceZoneBoundary(polygon([square, holeInside])).valid, true);
  assert.equal(validateServiceZoneBoundary(polygon([square, holeOutside])).valid, false);
});

test("allows MultiPolygon components that meet at one point", () => {
  const pointTouching = [[square], [[[2, 2], [4, 2], [4, 4], [2, 4], [2, 2]]]];
  assert.equal(validateServiceZoneBoundary({ type: "MultiPolygon", coordinates: pointTouching }).valid, true);
});

test("rejects MultiPolygon components that share a boundary segment", () => {
  const sharedEdge = [[square], [[[2, 0], [4, 0], [4, 2], [2, 2], [2, 0]]]];
  assert.equal(validateServiceZoneBoundary({ type: "MultiPolygon", coordinates: sharedEdge }).valid, false);
});

test("rejects MultiPolygon components that overlap after a single boundary contact", () => {
  const container = [[[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]]];
  const contained = [[[0, 2], [1, 1], [1, 3], [0, 2]]];
  assert.equal(validateServiceZoneBoundary({ type: "MultiPolygon", coordinates: [container, contained] }).valid, false);
});

test("validates large rings above the former 2,000-position ceiling", () => {
  const ring = Array.from({ length: 10_000 }, (_, index) => {
    const angle = (index / 10_000) * Math.PI * 2;
    return [Math.cos(angle), Math.sin(angle)];
  });
  ring.push(ring[0]);
  const startedAt = performance.now();
  const result = validateServiceZoneBoundary(polygon([ring]));
  assert.equal(result.valid, true, result.issues.join("; "));
  assert.ok(performance.now() - startedAt < 5_000, "10k-position ring should validate within the regression budget");
});


test("selected-LGA containment evaluates the union of adjacent canonical LGA boundaries", async () => {
  const { serviceZoneBoundaryContainedByUnionValidated, serviceZoneBoundaryContainsValidated } = await import("./geojson-boundary.js");
  const westLga = polygon([[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]]);
  const eastLga = polygon([[[2, 0], [4, 0], [4, 2], [2, 2], [2, 0]]]);
  const spanningZone = polygon([[[1, 0.5], [3, 0.5], [3, 1.5], [1, 1.5], [1, 0.5]]]);
  assert.equal(serviceZoneBoundaryContainsValidated(westLga, spanningZone), false);
  assert.equal(serviceZoneBoundaryContainsValidated(eastLga, spanningZone), false);
  assert.equal(serviceZoneBoundaryContainedByUnionValidated([westLga, eastLga], spanningZone), true);
});
