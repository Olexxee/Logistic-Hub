import test from "node:test";
import assert from "node:assert/strict";
import { sha256NormalizedTextLineEndings } from "../src/modules/geography/grid3-source-integrity.js";

test("normalizes CRLF to LF before hashing text artifacts", () => {
  const lf = Buffer.from('{"type":"FeatureCollection"}\n', "utf8");
  const crlf = Buffer.from('{"type":"FeatureCollection"}\r\n', "utf8");

  assert.equal(
    sha256NormalizedTextLineEndings(crlf),
    sha256NormalizedTextLineEndings(lf),
  );
});

test("still detects content changes after line-ending normalization", () => {
  const expected = Buffer.from('{"features":[]}\r\n', "utf8");
  const changed = Buffer.from('{"features":[1]}\r\n', "utf8");

  assert.notEqual(
    sha256NormalizedTextLineEndings(changed),
    sha256NormalizedTextLineEndings(expected),
  );
});

test("does not normalize lone carriage returns or other whitespace", () => {
  const lf = Buffer.from('{"value":"a\\rb"}\n', "utf8");
  const changed = Buffer.from('{"value":"a b"}\n', "utf8");

  assert.notEqual(
    sha256NormalizedTextLineEndings(lf),
    sha256NormalizedTextLineEndings(changed),
  );
});
