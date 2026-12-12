import { createHash } from "node:crypto";
import { sha256NormalizedTextLineEndings } from "./grid3-source-integrity.js";
const sha = value => createHash("sha256").update(value).digest("hex");
function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

const props = feature => feature?.properties && typeof feature.properties === "object" ? feature.properties : {};
const first = (p, keys) => { for (const k of keys) if (p[k] !== undefined && p[k] !== null && String(p[k]).trim()) return String(p[k]).trim(); return null; };

function geometryIssues(g, label) {
  const issues = [];
  if (!g || !["Polygon","MultiPolygon"].includes(g.type) || !Array.isArray(g.coordinates)) return [`${label}: expected Polygon or MultiPolygon.`];
  const polygons = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
  if (!polygons.length) return [`${label}: empty geometry.`];
  let positions = 0;
  for (let p=0;p<polygons.length;p++) {
    const rings=polygons[p];
    if (!Array.isArray(rings)||!rings.length) { issues.push(`${label}: polygon ${p} has no exterior ring.`); continue; }
    for (let r=0;r<rings.length;r++) {
      const ring=rings[r];
      if (!Array.isArray(ring)||ring.length<4) { issues.push(`${label}: ring ${p}/${r} has fewer than four positions.`); continue; }
      let area=0;
      for (let i=0;i<ring.length;i++) {
        const point=ring[i]; positions++;
        if (!Array.isArray(point)||point.length<2||!Number.isFinite(point[0])||!Number.isFinite(point[1])||point[0]<-180||point[0]>180||point[1]<-90||point[1]>90) { issues.push(`${label}: invalid WGS84 position in ring ${p}/${r}.`); break; }
        if (i) area += ring[i-1][0]*point[1]-point[0]*ring[i-1][1];
      }
      const a=ring[0],b=ring[ring.length-1];
      if (Array.isArray(a)&&Array.isArray(b)&&(a[0]!==b[0]||a[1]!==b[1])) issues.push(`${label}: ring ${p}/${r} is not closed.`);
      if (Math.abs(area)<1e-12) issues.push(`${label}: ring ${p}/${r} has zero area.`);
    }
  }
  if (positions>500000) issues.push(`${label}: exceeds 500,000 positions.`);
  return issues;
}

function toRecord(feature, level) {
  const p=props(feature), state=level==="STATE";
  const sourceName=first(p,state?["statename","state_name","name"]:["lganame","lga_name","name"]);
  const sourceFeatureId=first(p,["uniq_id","FID","OBJECTID","objectid","globalid"]);
  if (!sourceName||!sourceFeatureId) throw new Error(`${level} feature missing source name or stable source ID.`);
  return {
    level, sourceFeatureId, sourceName,
    sourceCode:first(p,state?["statecode"]:["lgacode","amapcode"]),
    parentSourceName:state?null:first(p,["statename","state_name"]),
    parentSourceCode:state?null:first(p,["statecode"]),
    geometry:feature.geometry,
    geometrySha256:sha(stableStringify(feature.geometry)),
    validationStatus:"STRUCTURE_VALIDATED",
  };
}

export function prepareNigeriaBoundaryImport({statesRaw,lgasRaw,manifest,expectedStates=37,expectedLgas=774,expectedFctAreaCouncils=6}) {
  const states=JSON.parse(statesRaw), lgas=JSON.parse(lgasRaw), issues=[];
  for (const [key,raw] of [["states",statesRaw],["lgas",lgasRaw]]) {
    if (sha256NormalizedTextLineEndings(raw)!==manifest?.files?.[key]?.sha256) issues.push(`${key}: SHA-256 does not match manifest.`);
  }
  if (states.type!=="FeatureCollection"||!Array.isArray(states.features)) issues.push("states: invalid FeatureCollection.");
  if (lgas.type!=="FeatureCollection"||!Array.isArray(lgas.features)) issues.push("lgas: invalid FeatureCollection.");
  if (states.features?.length!==expectedStates) issues.push(`states: expected ${expectedStates} features.`);
  if (lgas.features?.length!==expectedLgas) issues.push(`lgas: expected ${expectedLgas} features.`);
  if (manifest?.license!=="CC BY 4.0"||!manifest?.attribution||!manifest?.retrievedAt) issues.push("manifest: expected CC BY 4.0, attribution and retrieval timestamp.");
  if (issues.length) throw new Error(issues.join("\n"));
  const features=[], seen=new Set();
  for (const [collection,level] of [[states,"STATE"],[lgas,"LGA"]]) for (const feature of collection.features) {
    const row=toRecord(feature,level), key=`${level}:${row.sourceFeatureId}`;
    if (seen.has(key)) throw new Error(`Duplicate source feature identifier: ${key}`);
    seen.add(key);
    const errors=geometryIssues(row.geometry,`${level} ${row.sourceName}`);
    if (errors.length) throw new Error(errors.join("\n"));
    features.push(row);
  }
  const fct=features.filter(f=>f.level==="LGA"&&["fct","fct abuja","federal capital territory"].includes(String(f.parentSourceName??"").trim().toLowerCase().replace(/\s+/g," "))).length;
  if (fct!==expectedFctAreaCouncils) throw new Error(`Expected ${expectedFctAreaCouncils} FCT Area Councils; received ${fct}.`);
  return {
    dataset:{
      sourceKey:"GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
      sourceVersion:`${manifest.files.states.sha256}-${manifest.files.lgas.sha256}`,
      sourceName:manifest.dataset,sourceUrl:"https://grid3.gov.ng/",
      license:manifest.license,attribution:manifest.attribution,
      retrievedAt:new Date(manifest.retrievedAt),manifest,
    },
    features,
    counts:{states:states.features.length,lgas:lgas.features.length,total:features.length,fctAreaCouncils:fct},
    validation:{structureValidated:true,topologyValidated:false,canonicalRecordsModified:false,canonicalIdentityMappingPerformed:false,
      note:"WGS84 ranges, ring closure and non-zero ring area checked. Self-intersections, hole containment, polygon validity and state/LGA nesting are not certified."},
  };
}
