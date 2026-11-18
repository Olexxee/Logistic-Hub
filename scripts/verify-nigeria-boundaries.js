import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { buildNigeriaBoundaryVerificationReport } from "../src/modules/geography/nigeria-boundary-verification.js";

const directory = resolve(process.cwd(), "data/reference/nigeria");
const prisma = new PrismaClient();

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") {
      throw new Error("Boundary source files are missing. Run npm run db:download:nigeria-boundaries first.");
    }
    throw error;
  }
}

async function main() {
  const [statesSource, lgasSource, manifest] = await Promise.all([
    readJson(resolve(directory, "grid3-nigeria-states.geojson")),
    readJson(resolve(directory, "grid3-nigeria-lgas.geojson")),
    readJson(resolve(directory, "manifest.json")),
  ]);
  const countries = await prisma.country.findMany({
    where: { OR: [{ code: "NG" }, { name: { equals: "Nigeria", mode: "insensitive" } }] },
    select: { id: true, code: true, name: true },
  });
  const countryIds = countries.map(item => item.id);
  const states = countryIds.length
    ? await prisma.state.findMany({
      where: { countryId: { in: countryIds } },
      select: { id: true, countryId: true, code: true, name: true, isActive: true },
    })
    : [];
  const lgas = states.length
    ? await prisma.lGA.findMany({
      where: { stateId: { in: states.map(item => item.id) } },
      select: { id: true, stateId: true, code: true, name: true },
    })
    : [];
  const report = buildNigeriaBoundaryVerificationReport({
    countries, states, lgas,
    stateFeatureCollection: statesSource,
    lgaFeatureCollection: lgasSource,
    source: {
      dataset: manifest.dataset,
      license: manifest.license,
      attribution: manifest.attribution,
      retrievedAt: manifest.retrievedAt,
      files: manifest.files,
      intendedUse: manifest.intendedUse,
    },
  });
  console.log(JSON.stringify(report, null, 2));
  if (report.issues.length) process.exitCode = 2;
}

main()
  .catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
