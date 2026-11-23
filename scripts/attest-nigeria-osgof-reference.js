import { copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildOsgofReferenceAcquisitionManifest } from "../src/modules/geography/nigeria-osgof-reference-acquisition.js";

const args = process.argv.slice(2);
const option = name => args.find(value => value.startsWith("--" + name + "="))?.slice(name.length + 3);

async function main() {
  const inputPath = option("file");
  const metadataPath = option("metadata");
  if (!inputPath || !metadataPath) {
    throw new Error("Usage: npm run db:attest:nigeria-osgof -- --file=path/to/original-file --metadata=path/to/source-metadata.json");
  }
  const sourcePath = resolve(inputPath);
  const metadata = JSON.parse(await readFile(resolve(metadataPath), "utf8"));
  const sourceStat = await stat(sourcePath);
  if (!sourceStat.isFile()) throw new Error("The --file path must identify a regular file.");
  const bytes = await readFile(sourcePath);
  const manifest = buildOsgofReferenceAcquisitionManifest({
    metadata,
    originalFilename: basename(sourcePath),
    bytes,
  });

  const outputDir = resolve(process.cwd(), option("output") ?? "data/reference/nigeria/osgof");
  await mkdir(outputDir, { recursive: true });
  const extension = extname(sourcePath).toLowerCase() || ".bin";
  const storedFilename = "osgof-reference-" + manifest.originalFile.sha256 + extension;
  const storedPath = resolve(outputDir, storedFilename);
  try {
    await copyFile(sourcePath, storedPath, 1);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const existing = await readFile(storedPath);
    if (!existing.equals(bytes)) throw new Error("Hash-addressed destination exists with different bytes.");
  }
  manifest.originalFile.storedFilename = storedFilename;
  manifest.originalFile.storedPath = storedPath;
  await writeFile(resolve(outputDir, "acquisition-manifest.json"), JSON.stringify(manifest, null, 2) + "\n", { encoding: "utf8", flag: "wx" })
    .catch(async error => {
      if (error.code !== "EEXIST") throw error;
      const existing = JSON.parse(await readFile(resolve(outputDir, "acquisition-manifest.json"), "utf8"));
      if (existing.originalFile?.sha256 !== manifest.originalFile.sha256) {
        throw new Error("An acquisition manifest already exists for a different source. Preserve it and use a separate output directory.");
      }
    });
  console.log(JSON.stringify({ outcome: manifest.outcome, sha256: manifest.originalFile.sha256,
    byteLength: manifest.originalFile.byteLength, storedFilename, review: manifest.review, safety: manifest.safety }, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
