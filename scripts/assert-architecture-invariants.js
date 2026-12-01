import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  evaluateArchitectureInvariants,
  formatArchitectureInvariantSummary,
} from "./lib/architecture-invariants.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const reportPath = path.resolve(process.argv[2] ?? path.join(ROOT, "topology-artifacts/model-ownership.json"));
const report = JSON.parse(await readFile(reportPath, "utf8"));
const result = evaluateArchitectureInvariants(report);
process.stdout.write(formatArchitectureInvariantSummary(result));
if (!result.passed) process.exitCode = 1;
