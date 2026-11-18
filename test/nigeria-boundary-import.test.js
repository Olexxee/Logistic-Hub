import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {prepareNigeriaBoundaryImport} from "../src/modules/geography/nigeria-boundary-import.js";
const geometry={type:"Polygon",coordinates:[[[0,0],[1,0],[1,1],[0,1],[0,0]]]};
const feature=(properties,id)=>({type:"Feature",id,properties,geometry});
function fixture(){
 const s=JSON.stringify({type:"FeatureCollection",features:[feature({statename:"State X",statecode:"SX",uniq_id:"s1"},"s1")]})+"\n";
 const l=JSON.stringify({type:"FeatureCollection",features:[feature({lganame:"LGA A",lgacode:"1",statename:"State X",statecode:"SX",uniq_id:"l1"},"l1"),feature({lganame:"LGA B",lgacode:"2",statename:"State X",statecode:"SX",uniq_id:"l2"},"l2")]})+"\n";
 const hash=v=>createHash("sha256").update(v).digest("hex");
 return {statesRaw:s,lgasRaw:l,manifest:{dataset:"Test",license:"CC BY 4.0",attribution:"Test attribution",retrievedAt:"2026-01-01T00:00:00.000Z",files:{states:{sha256:hash(s)},lgas:{sha256:hash(l)}}}};
}
const options={expectedStates:1,expectedLgas:2,expectedFctAreaCouncils:0};
test("prepares source polygons without canonical name matching",()=>{
 const r=prepareNigeriaBoundaryImport({...fixture(),...options});
 assert.equal(r.counts.total,3);assert.equal(r.features[1].sourceName,"LGA A");
 assert.equal(r.validation.canonicalIdentityMappingPerformed,false);assert.equal(r.validation.topologyValidated,false);
 assert.match(r.dataset.sourceVersion,/^[a-f0-9]{64}-[a-f0-9]{64}$/);
});
test("rejects source files whose checksum differs from manifest",()=>{
 const f=fixture();f.statesRaw+=" ";
 assert.throws(()=>prepareNigeriaBoundaryImport({...f,...options}),/SHA-256/);
});
test("rejects duplicate source feature identifiers",()=>{
 const f=fixture(),l=JSON.parse(f.lgasRaw);l.features[1].properties.uniq_id="l1";f.lgasRaw=JSON.stringify(l)+"\n";
 f.manifest.files.lgas.sha256=createHash("sha256").update(f.lgasRaw).digest("hex");
 assert.throws(()=>prepareNigeriaBoundaryImport({...f,...options}),/Duplicate source feature identifier/);
});
test("rejects open rings",()=>{
 const f=fixture(),s=JSON.parse(f.statesRaw);s.features[0].geometry.coordinates[0][4]=[0,.5];f.statesRaw=JSON.stringify(s)+"\n";
 f.manifest.files.states.sha256=createHash("sha256").update(f.statesRaw).digest("hex");
 assert.throws(()=>prepareNigeriaBoundaryImport({...f,...options}),/not closed|zero area/);
});
