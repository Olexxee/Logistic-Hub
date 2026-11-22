import { createHash } from "node:crypto";

/**
 * Hash UTF-8 text after normalizing Windows CRLF line endings to LF.
 * This keeps checked-in text artifacts verifiable across Git checkout modes
 * without normalizing any other content.
 *
 * @param {Buffer|string} input
 * @returns {string}
 */
export function sha256NormalizedTextLineEndings(input) {
  const text = Buffer.isBuffer(input) ? input.toString("utf8") : String(input);
  return createHash("sha256")
    .update(text.replace(/\r\n/g, "\n"), "utf8")
    .digest("hex");
}
