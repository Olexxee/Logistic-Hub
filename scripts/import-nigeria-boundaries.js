import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { prepareNigeriaBoundaryImport } from "../src/modules/geography/nigeria-boundary-import.js";
const prisma=new PrismaClient(), dir=resolve(process.cwd(),"data/reference/nigeria");
const apply=process.argv.includes("--apply"), confirm=process.argv.includes("--confirm-production");
const read=name=>readFile(resolve(dir,name),"utf8");
function productionTarget() {
  try { const host=new URL(process.env.DATABASE_URL).hostname.toLowerCase(); return process.env.NODE_ENV==="production"||host.includes("prisma.io")||host.includes("render.com"); }
  catch { return process.env.NODE_ENV==="production"; }
}
async function main() {
  const [statesRaw,lgasRaw,manifestRaw]=await Promise.all([read("grid3-nigeria-states.geojson"),read("grid3-nigeria-lgas.geojson"),read("manifest.json")]);
  const prepared=prepareNigeriaBoundaryImport({statesRaw,lgasRaw,manifest:JSON.parse(manifestRaw)});
  console.log(JSON.stringify({mode:apply?"APPLY":"DRY_RUN",dataset:prepared.dataset,counts:prepared.counts,validation:prepared.validation,databaseMutationPerformed:false},null,2));
  if (!apply) { console.log("Dry run only. Add --apply to persist this reference snapshot."); return; }
  if (productionTarget()&&!confirm) throw new Error("Production database detected. Review dry-run output, then explicitly pass --confirm-production.");
  await prisma.$transaction(async tx=>{
    const dataset=await tx.administrativeBoundaryDataset.upsert({
      where:{sourceKey_sourceVersion:{sourceKey:prepared.dataset.sourceKey,sourceVersion:prepared.dataset.sourceVersion}},
      create:prepared.dataset,
      update:{sourceName:prepared.dataset.sourceName,sourceUrl:prepared.dataset.sourceUrl,license:prepared.dataset.license,attribution:prepared.dataset.attribution,retrievedAt:prepared.dataset.retrievedAt,manifest:prepared.dataset.manifest,verificationStatus:"PENDING",verificationReportSha256:null,verificationCanonicalSnapshotDigest:null,verifiedAt:null,verifiedByUserId:null,verificationRevision:{increment:1}},
    });
    await tx.administrativeBoundaryFeature.deleteMany({where:{datasetId:dataset.id}});
    for(let i=0;i<prepared.features.length;i+=50) await tx.administrativeBoundaryFeature.createMany({data:prepared.features.slice(i,i+50).map(f=>({...f,datasetId:dataset.id}))});
  },{maxWait:10000,timeout:120000});
  console.log(JSON.stringify({outcome:"REFERENCE_POLYGONS_IMPORTED",counts:prepared.counts,databaseMutationPerformed:true,canonicalAdministrativeRecordsModified:false,serviceZonesModified:false,topologyCertified:false},null,2));
}
main().catch(error=>{console.error(error.message);process.exitCode=1;}).finally(()=>prisma.$disconnect());
