import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { buildLegacyNigeriaComparisonRecovery } from "../src/modules/geography/nigeria-legacy-comparison-recovery.js";

const directory = resolve(process.cwd(), "data/reference/nigeria");
const prisma = new PrismaClient();
const outputArg = process.argv.slice(2).find(value => value.startsWith("--output="))?.slice("--output=".length);
const outputPath = outputArg ? resolve(process.cwd(), outputArg) : null;

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") throw new Error("GRID3 source files are missing. Run npm run db:download:nigeria-boundaries first.");
    throw error;
  }
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  }
  return value;
}

async function main() {
  const [sourceStates, sourceLgas, manifest, countries] = await Promise.all([
    readJson(resolve(directory, "grid3-nigeria-states.geojson")),
    readJson(resolve(directory, "grid3-nigeria-lgas.geojson")),
    readJson(resolve(directory, "manifest.json")),
    prisma.country.findMany({
      where: { OR: [{ code: "NG" }, { name: { equals: "Nigeria", mode: "insensitive" } }] },
      select: { id: true, code: true, name: true },
    }),
  ]);
  const countryIds = countries.map(row => row.id);
  const states = countryIds.length ? await prisma.state.findMany({
    where: { countryId: { in: countryIds } },
    select: { id: true, countryId: true, code: true, name: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  }) : [];
  const lgas = states.length ? await prisma.lGA.findMany({
    where: { stateId: { in: states.map(row => row.id) } },
    select: { id: true, stateId: true, code: true, name: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  }) : [];

  const canonicalSnapshot = {
    countries: countries.slice().sort((a, b) => a.id.localeCompare(b.id)),
    states: states.slice().sort((a, b) => a.id.localeCompare(b.id)),
    lgas: lgas.slice().sort((a, b) => a.id.localeCompare(b.id)),
  };
  const canonicalSnapshotSha256 = createHash("sha256")
    .update(JSON.stringify(stable(canonicalSnapshot)))
    .digest("hex");

  const report = buildLegacyNigeriaComparisonRecovery({
    stateFeatureCollection: sourceStates,
    lgaFeatureCollection: sourceLgas,
    manifest,
    countries,
    states,
    lgas,
  });
  report.canonicalSnapshot = {
    algorithm: "sha256(JSON.stringify(recursively-key-sorted snapshot))",
    sha256: canonicalSnapshotSha256,
    counts: { countries: countries.length, states: states.length, lgas: lgas.length },
  };
  const serialized = JSON.stringify(report, null, 2);
  if (outputPath) await writeFile(outputPath, `${serialized}\\n`, "utf8");
  console.log(serialized);
  if (report.findings.length) process.exitCode = 2;
}

main()
  .catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
