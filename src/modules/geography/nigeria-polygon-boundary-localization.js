const R = 6378137;
const X = R * Math.cos(Math.PI / 6);
const Y = R / Math.cos(Math.PI / 6);
const CELL = 5000;
const MAX_RING = 12;
const SPACING = 250;
const PRECISION = 1000;
export const PRIORITY_NIGERIA_STATES = ["Adamawa", "Gombe", "Kebbi", "Sokoto", "Zamfara"];
export const ALL_NIGERIA_STATES = [
  "Abia", "Adamawa", "Akwa Ibom", "Anambra", "Bauchi", "Bayelsa", "Benue", "Borno",
  "Cross River", "Delta", "Ebonyi", "Edo", "Ekiti", "Enugu", "Federal Capital Territory",
  "Gombe", "Imo", "Jigawa", "Kaduna", "Kano", "Katsina", "Kebbi", "Kogi", "Kwara",
  "Lagos", "Nasarawa", "Niger", "Ogun", "Ondo", "Osun", "Oyo", "Plateau", "Rivers",
  "Sokoto", "Taraba", "Yobe", "Zamfara",
];

const norm = value => String(value ?? "").normalize("NFKC").trim().toLocaleLowerCase("en")
  .replace(/[’‘\x60´]/g, "'").replace(/[‐-‒–—]/g, "-").replace(/\s+/g, " ");
const keyOf = value => {
  const key = norm(value);
  if (key === "fct" || key === "federal capital territory") return "federal capital territory";
  if (key === "akwa lbom") return "akwa ibom";
  if (key === "nassarawa") return "nasarawa";
  return key;
};
const project = ([lon, lat]) => {
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90) throw new Error("Invalid GeoJSON coordinate.");
  return [X * lon * Math.PI / 180, Y * Math.sin(lat * Math.PI / 180)];
};
const pointKey = p => Math.round(p[0] * PRECISION) + "," + Math.round(p[1] * PRECISION);
const edgeKey = (a,b) => {
  const x=pointKey(a), y=pointKey(b);
  return x < y ? x+"|"+y : y+"|"+x;
};
function ringsOf(geometry) {
  if (!geometry || !["Polygon","MultiPolygon"].includes(geometry.type)) throw new Error("Only Polygon and MultiPolygon geometries are supported.");
  return geometry.type === "Polygon" ? geometry.coordinates : geometry.coordinates.flat();
}
function projectedPolygons(feature) {
  const polygons=feature.geometry.type==="Polygon"?[feature.geometry.coordinates]:feature.geometry.coordinates;
  return polygons.map(polygon=>polygon.map(ring=>ring.map(project)));
}
function featureIdentity(feature, index) {
  return feature.id ?? feature.properties?.id ?? feature.properties?.adm2cd ?? feature.properties?.adm2_pcode ?? feature.properties?.shapeID ?? "feature-index-"+index;
}
function collectBoundary(features, label) {
  const map = new Map();
  const polygons = features.map((feature,index)=>({id:featureIdentity(feature,index), rings:projectedPolygons(feature)}));
  features.forEach((feature,featureIndex)=>{
    const featureId=featureIdentity(feature,featureIndex);
    ringsOf(feature.geometry).forEach((ring,ringIndex)=>{
      for(let segmentIndex=1;segmentIndex<ring.length;segmentIndex++){
        const a=project(ring[segmentIndex-1]), b=project(ring[segmentIndex]);
        if(Math.hypot(b[0]-a[0],b[1]-a[1])<0.01) continue;
        const k=edgeKey(a,b);
        const item=map.get(k);
        const provenance={featureId,featureIndex,ringIndex,segmentIndex};
        if(item){item.count++;item.provenance.push(provenance);}
        else map.set(k,{a,b,count:1,provenance:[provenance]});
      }
    });
  });
  const edges=[...map.values()].filter(x=>x.count===1);
  if(!edges.length) throw new Error(label+" produced no external boundary edges.");
  return {edges, repeated:[...map.values()].filter(x=>x.count>1), candidateCount:map.size, polygons};
}
function pointOnSegment(point, a, b, toleranceMeters=0.01) {
  const dx=b[0]-a[0], dy=b[1]-a[1];
  const length2=dx*dx+dy*dy;
  if(length2===0)return Math.hypot(point[0]-a[0],point[1]-a[1])<=toleranceMeters;
  const t=((point[0]-a[0])*dx+(point[1]-a[1])*dy)/length2;
  if(t < 0 || t > 1)return false;
  const projection=[a[0]+t*dx,a[1]+t*dy];
  return Math.hypot(point[0]-projection[0],point[1]-projection[1])<=toleranceMeters;
}
function pointOnRing(point, ring) {
  for(let i=1;i<ring.length;i++)if(pointOnSegment(point,ring[i-1],ring[i]))return true;
  return false;
}
function insideRing(point, ring) {
  if(pointOnRing(point,ring))return false;
  let inside=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const [xi,yi]=ring[i], [xj,yj]=ring[j];
    if(((yi>point[1])!==(yj>point[1])) && point[0]<(xj-xi)*(point[1]-yi)/(yj-yi)+xi) inside=!inside;
  }
  return inside;
}
function insidePolygon(point, rings) {
  if(!rings.length || rings.some(ring=>pointOnRing(point,ring)))return false;
  if(!insideRing(point,rings[0]))return false;
  for(let i=1;i<rings.length;i++)if(insideRing(point,rings[i]))return false;
  return true;
}
function classifyOsgofEdges(boundary) {
  const byId=new Map(boundary.polygons.map(p=>[p.id,p.rings]));
  const allSegments=[];
  for(const polygon of boundary.polygons){
    polygon.rings.forEach((rings,ringIndex)=>rings.forEach((ring,segmentRingIndex)=>{
      for(let i=1;i<ring.length;i++){
        const a=ring[i-1],b=ring[i];
        if(Math.hypot(b[0]-a[0],b[1]-a[1])<0.01)continue;
        allSegments.push({a,b,provenance:[{featureId:polygon.id,ringIndex:segmentRingIndex,segmentIndex:i}]});
      }
    }));
  }
  const allSegmentIndex=segmentIndex(allSegments);
  const possibleInternal=[], externalCandidates=[];
  for(const edge of boundary.edges){
    const midpoint=[(edge.a[0]+edge.b[0])/2,(edge.a[1]+edge.b[1])/2];
    const own=new Set(edge.provenance.map(p=>p.featureId));
    const containing=[...byId.entries()].filter(([id,polygons])=>!own.has(id)&&polygons.some(rings=>insidePolygon(midpoint,rings))).map(([id])=>id);
    const boundaryMatches=[];
    const endpointContacts=[];
    for(const candidate of segmentCandidates(edge,allSegmentIndex)){
      if(candidate.provenance?.every(p=>own.has(p.featureId)))continue;
      const overlap=collinearOverlap(edge,candidate);
      const match=candidate.provenance?.[0];
      if(!match)continue;
      const provenance={featureId:match.featureId,ringIndex:match.ringIndex,segmentIndex:match.segmentIndex};
      if(overlap.overlapMeters>0.5&&overlap.maximumLineOffsetMeters<=0.05){
        if(!boundaryMatches.some(x=>x.featureId===match.featureId&&x.ringIndex===match.ringIndex&&x.segmentIndex===match.segmentIndex)){
          boundaryMatches.push({...provenance,maximumLineOffsetMeters:overlap.maximumLineOffsetMeters,overlapMeters:overlap.overlapMeters});
        }
      }else if(overlap.endpointDistanceMeters<=0.05){
        if(!endpointContacts.some(x=>x.featureId===match.featureId&&x.ringIndex===match.ringIndex&&x.segmentIndex===match.segmentIndex)){
          endpointContacts.push({...provenance,distanceMeters:overlap.endpointDistanceMeters});
        }
      }
    }
    const record={
      featureIds:[...own],
      segmentIndexes:edge.provenance.map(p=>({featureId:p.featureId,ringIndex:p.ringIndex,segmentIndex:p.segmentIndex})),
      midpoint:[Number((midpoint[0]/X*180/Math.PI).toFixed(6)),Number((Math.asin(Math.max(-1,Math.min(1,midpoint[1]/Y)))*180/Math.PI).toFixed(6))],
      lengthMeters:Math.hypot(edge.b[0]-edge.a[0],edge.b[1]-edge.a[1]),
      containingOtherLgaFeatureIds:containing,
      coincidentOtherLgaBoundarySegments:boundaryMatches,
      endpointOnlyOtherLgaBoundarySegments:endpointContacts,
    };
    if(containing.length||boundaryMatches.length)possibleInternal.push(record);else externalCandidates.push(record);
  }
  return {possibleInternal,externalCandidates};
}
function segmentCandidates(edge,index,padding=0.05) {
  const minX=Math.floor((Math.min(edge.a[0],edge.b[0])-padding)/CELL);
  const maxX=Math.floor((Math.max(edge.a[0],edge.b[0])+padding)/CELL);
  const minY=Math.floor((Math.min(edge.a[1],edge.b[1])-padding)/CELL);
  const maxY=Math.floor((Math.max(edge.a[1],edge.b[1])+padding)/CELL);
  if((maxX-minX+1)*(maxY-minY+1)>2000)throw new Error("A boundary query spans too many spatial-index cells.");
  const found=new Set();
  for(let x=minX;x<=maxX;x++)for(let y=minY;y<=maxY;y++){
    for(const candidate of index.get(x+":"+y)??[])found.add(candidate);
  }
  return [...found];
}
function collinearOverlap(source,target) {
  const dx=source.b[0]-source.a[0],dy=source.b[1]-source.a[1];
  const length=Math.hypot(dx,dy);
  if(length===0)return {overlapMeters:0,maximumLineOffsetMeters:Infinity,endpointDistanceMeters:Infinity};
  const ux=dx/length,uy=dy/length;
  const perpendicular=point=>Math.abs((point[0]-source.a[0])*(-uy)+(point[1]-source.a[1])*ux);
  const projectAlong=point=>(point[0]-source.a[0])*ux+(point[1]-source.a[1])*uy;
  const offsets=[perpendicular(target.a),perpendicular(target.b)];
  const targetStart=projectAlong(target.a),targetEnd=projectAlong(target.b);
  const overlapMeters=Math.max(0,Math.min(length,Math.max(targetStart,targetEnd))-Math.max(0,Math.min(targetStart,targetEnd)));
  const endpointDistanceMeters=Math.min(
    Math.hypot(source.a[0]-target.a[0],source.a[1]-target.a[1]),
    Math.hypot(source.a[0]-target.b[0],source.a[1]-target.b[1]),
    Math.hypot(source.b[0]-target.a[0],source.b[1]-target.a[1]),
    Math.hypot(source.b[0]-target.b[0],source.b[1]-target.b[1]),
  );
  return {overlapMeters,maximumLineOffsetMeters:Math.max(...offsets),endpointDistanceMeters};
}
function segmentDistance(point, edge) {
  const dx=edge.b[0]-edge.a[0], dy=edge.b[1]-edge.a[1];
  const length2=dx*dx+dy*dy;
  const t=length2===0?0:Math.max(0,Math.min(1,((point[0]-edge.a[0])*dx+(point[1]-edge.a[1])*dy)/length2));
  const x=edge.a[0]+t*dx, y=edge.a[1]+t*dy;
  return Math.hypot(point[0]-x,point[1]-y);
}
function segmentIndex(edges) {
  const cells=new Map();
  for(const edge of edges){
    const minX=Math.floor(Math.min(edge.a[0],edge.b[0])/CELL), maxX=Math.floor(Math.max(edge.a[0],edge.b[0])/CELL);
    const minY=Math.floor(Math.min(edge.a[1],edge.b[1])/CELL), maxY=Math.floor(Math.max(edge.a[1],edge.b[1])/CELL);
    if((maxX-minX+1)*(maxY-minY+1)>2000) throw new Error("A boundary segment spans too many spatial-index cells.");
    for(let x=minX;x<=maxX;x++) for(let y=minY;y<=maxY;y++){
      const k=x+":"+y;if(!cells.has(k))cells.set(k,[]);cells.get(k).push(edge);
    }
  }
  return cells;
}
function nearestSegmentDistance(point,index,excludedFeatureIds=new Set(),allowNoMatch=false) {
  const cx=Math.floor(point[0]/CELL), cy=Math.floor(point[1]/CELL);
  let best=Infinity, bestEdge=null;
  for(let ring=0;ring<=MAX_RING;ring++){
    for(let dx=-ring;dx<=ring;dx++) for(let dy=-ring;dy<=ring;dy++){
      if(Math.max(Math.abs(dx),Math.abs(dy))!==ring)continue;
      for(const edge of index.get((cx+dx)+":"+(cy+dy))??[]){
        if(edge.provenance?.every(p=>excludedFeatureIds.has(p.featureId)))continue;
        const distance=segmentDistance(point,edge);
        if(distance<best){best=distance;bestEdge=edge;}
      }
    }
    if(Number.isFinite(best)&&ring*CELL>=best+CELL*Math.SQRT2)break;
  }
  if(!Number.isFinite(best)){if(allowNoMatch)return {distance:Infinity,edge:null};throw new Error("Nearest-segment search exceeded 60 km.");}
  return {distance:best,edge:bestEdge};
}
function samplesFor(edges) {
  const samples=[];
  edges.forEach((edge,edgeIndex)=>{
    const length=Math.hypot(edge.b[0]-edge.a[0],edge.b[1]-edge.a[1]);
    const count=Math.max(1,Math.ceil(length/SPACING));
    for(let i=0;i<count;i++){
      const t=(i+0.5)/count;
      samples.push({
        point:[edge.a[0]+(edge.b[0]-edge.a[0])*t,edge.a[1]+(edge.b[1]-edge.a[1])*t],
        edgeIndex, sampleIndex:i, edgeSampleCount:count, edgeStart:edge.a, edgeEnd:edge.b, stepLengthMeters:length/count, provenance:edge.provenance,
      });
    }
  });
  return samples;
}
function directedReview(sourceEdges,targetEdges,thresholdMeters) {
  const index=segmentIndex(targetEdges);
  const samples=samplesFor(sourceEdges);
  const reviewed=samples.map(sample=>{
    const nearest=nearestSegmentDistance(sample.point,index);
    return {...sample,distance:nearest.distance,targetProvenance:nearest.edge?.provenance??[]};
  });
  const sections=[];
  let current=null;
  const flush=()=>{if(current)sections.push(current);current=null;};
  for(let i=0;i<reviewed.length;i++){
    const sample=reviewed[i], flagged=sample.distance>thresholdMeters;
    const previous=reviewed[i-1];
    const sameEdgeRun=current && previous && previous.edgeIndex===sample.edgeIndex && previous.sampleIndex+1===sample.sampleIndex;
    const previousSource=previous?.provenance?.[0], currentSource=sample.provenance?.[0];
    const adjacentEdgeRun=current && previous && previous.edgeIndex+1===sample.edgeIndex && previous.sampleIndex+1===previous.edgeSampleCount && sample.sampleIndex===0 &&
      previousSource?.featureId===currentSource?.featureId && previousSource?.ringIndex===currentSource?.ringIndex && currentSource?.segmentIndex===previousSource?.segmentIndex+1 &&
      Math.hypot(previous.edgeEnd[0]-sample.edgeStart[0],previous.edgeEnd[1]-sample.edgeStart[1])<=0.01;
    const sameRun=sameEdgeRun||adjacentEdgeRun;
    if(!flagged){flush();continue;}
    if(!sameRun) {
      flush();
      const p=sample.provenance[0]??{};
      current={sourceFeatureId:p.featureId??null,sourceRingIndex:p.ringIndex??null,sourceSegmentStart:p.segmentIndex??null,sourceSegmentEnd:p.segmentIndex??null,sourceFeatureIds:[],sourceProvenance:[],sourceEdgeIndexes:[],targetFeatureIds:[],targetProvenance:[],sampleCount:0,approximateLengthMeters:0,maximumDeviationMeters:0,startCoordinate:null,endCoordinate:null};
    }
    if(!current.sourceEdgeIndexes.includes(sample.edgeIndex))current.sourceEdgeIndexes.push(sample.edgeIndex);
    current.sampleCount++;
    current.maximumDeviationMeters=Math.max(current.maximumDeviationMeters,sample.distance);
    current.approximateLengthMeters+=sample.stepLengthMeters;
    const coord=[Number((sample.point[0]/X*180/Math.PI).toFixed(6)),Number((Math.asin(Math.max(-1,Math.min(1,sample.point[1]/Y)))*180/Math.PI).toFixed(6))];
    if(!current.startCoordinate)current.startCoordinate=coord;
    current.endCoordinate=coord;
    for(const p of sample.provenance){
      const provenanceKey=[p.featureId,p.featureIndex,p.ringIndex,p.segmentIndex].join("|");
      if(!current.sourceProvenance.some(x=>[x.featureId,x.featureIndex,x.ringIndex,x.segmentIndex].join("|")===provenanceKey))current.sourceProvenance.push({...p});
      if(!current.sourceFeatureIds.includes(p.featureId))current.sourceFeatureIds.push(p.featureId);
      if(p.featureId===current.sourceFeatureId&&p.ringIndex===current.sourceRingIndex){
        current.sourceSegmentStart=Math.min(current.sourceSegmentStart??p.segmentIndex,p.segmentIndex);
        current.sourceSegmentEnd=Math.max(current.sourceSegmentEnd??p.segmentIndex,p.segmentIndex);
      }
    }
    for(const p of sample.targetProvenance){
      const provenanceKey=[p.featureId,p.featureIndex,p.ringIndex,p.segmentIndex].join("|");
      if(!current.targetProvenance.some(x=>[x.featureId,x.featureIndex,x.ringIndex,x.segmentIndex].join("|")===provenanceKey))current.targetProvenance.push({...p});
      if(!current.targetFeatureIds.includes(p.featureId))current.targetFeatureIds.push(p.featureId);
    }
  }
  flush();
  return {sampleCount:reviewed.length,exceedanceSampleCount:reviewed.filter(x=>x.distance>thresholdMeters).length,maximumDeviationMeters:Math.max(0,...reviewed.map(x=>x.distance)),sections};
}
function findStateFeature(collection,nameFields,state) {
  const fields=Array.isArray(nameFields)?nameFields:[nameFields];
  for(const nameField of fields){
    const found=collection.features.filter(f=>keyOf(f.properties?.[nameField])===keyOf(state));
    if(found.length===1)return found;
    if(found.length>1)throw new Error("Expected one "+state+" feature in "+nameField+" source; found "+found.length+".");
  }
  throw new Error("Expected one "+state+" feature in "+fields.join("/")+" source; found none.");
}
export function buildNigeriaPolygonBoundaryLocalization({grid3,ocha,osgof,priorityStates=PRIORITY_NIGERIA_STATES,thresholdMeters=1000,generatedAt=new Date().toISOString()}) {
  for(const [name,c] of [["GRID3",grid3],["OCHA",ocha],["OSGOF",osgof]])if(c?.type!=="FeatureCollection"||!Array.isArray(c.features))throw new Error(name+" must be a GeoJSON FeatureCollection.");
  if(!Number.isFinite(thresholdMeters)||thresholdMeters<=0)throw new Error("thresholdMeters must be positive.");
  if(!Array.isArray(priorityStates)||priorityStates.length===0)throw new Error("priorityStates must contain at least one recognized State.");
  const requestedStateKeys=priorityStates.map(keyOf);
  if(requestedStateKeys.some(key=>!ALL_NIGERIA_STATES.some(state=>keyOf(state)===key)))throw new Error("priorityStates contains an unrecognized Nigeria State.");
  if(new Set(requestedStateKeys).size!==requestedStateKeys.length)throw new Error("priorityStates must not contain duplicate State identities.");
  const sections=[];
  for(const state of priorityStates){
    const gf=findStateFeature(grid3,"statename",state);
    const of=findStateFeature(ocha,["adm1_en","adm1_name"],state);
    const lgas=osgof.features.filter(f=>keyOf(f.properties?.adm1nm)===keyOf(state));
    if(!lgas.length)throw new Error("No OSGOF LGA features found for "+state+".");
    const g=collectBoundary(gf,"GRID3 "+state),o=collectBoundary(of,"OCHA "+state),s=collectBoundary(lgas,"OSGOF "+state);
    const osgofTopology=classifyOsgofEdges(s);
    const pairs=[
      ["GRID3","OCHA",g.edges,o.edges],
      ["GRID3","OSGOF",g.edges,s.edges],
      ["OCHA","OSGOF",o.edges,s.edges],
    ];
    const comparisons={};
    for(const [a,b,ae,be] of pairs){
      comparisons[a.toLowerCase()+"Vs"+b]={
        source:a,target:b,thresholdMeters,
        sourceToTarget:directedReview(ae,be,thresholdMeters),
        targetToSource:directedReview(be,ae,thresholdMeters),
      };
    }
    sections.push({
      state,
      sourceFeatureCounts:{grid3:gf.length,ocha:of.length,osgofLgas:lgas.length},
      osgofTopology:{
        dissolveMethod:"Exact reversed/shared edge cancellation after 1 mm projected-endpoint quantization",
        candidateEdgeCount:s.candidateCount,
        repeatedSharedEdgeCount:s.repeated.length,
        possibleInternalEdgeCount:osgofTopology.possibleInternal.length,
        externalBoundaryCandidateCount:osgofTopology.externalCandidates.length,
        possibleInternalEdges:osgofTopology.possibleInternal,
        externalBoundaryCandidates:osgofTopology.externalCandidates,
        interpretation:"Possible internal edges are unmatched OSGOF edges whose midpoint falls inside another LGA polygon or which have more than 0.5 metres of collinear overlap with another LGA boundary segment within 0.05 metres lateral offset. Endpoint-only contacts are recorded separately and do not trigger this warning. This is a topology warning, not a definitive classification.",
      },
      comparisons,
      reviewStatus:"PENDING_HUMAN_GEOMETRY_AND_LINEAGE_REVIEW",
    });
  }
  return {
    reportType:"NIGERIA_PRIORITY_STATE_BOUNDARY_DISCREPANCY_LOCALIZATION",
    schemaVersion:2,generatedAt,outcome:"DIAGNOSTIC_ONLY_PENDING_HUMAN_REVIEW",
    method:{
      inputCrs:"EPSG:4326",analysisCrs:"EPSG:6933",
      distanceMethod:"Exact point-to-target-segment planar distance in projected coordinates; source boundary samples remain spaced at no more than 250 metres.",
      samplingSpacingMeters:SPACING,thresholdMeters,
      sectionGrouping:"Consecutive above-threshold samples are joined across the same edge and directly adjacent source-ring edges when feature, ring, segment order and shared endpoints agree; complete observed source and target feature/ring/segment provenance is retained.",
      coordinateOrder:"[longitude, latitude]",
      limitation:"Sections are candidate review locations, not legal boundary segments. Source lineage, topology, polygon overlay and legal instruments remain unverified.",
    },
    sourceIndependence:{
      GRID3AndOCHA:"Not established by geometric agreement; lineage may overlap.",
      OSGOF:"Not established; source lineage remains pending documentary verification.",
      rule:"Geometric similarity is not evidence of independent provenance or legal authority.",
    },
    priorityStates:[...priorityStates],counts:{states:sections.length,localizedSections:Object.values(sections).reduce((n,s)=>n+Object.values(s.comparisons).reduce((m,c)=>m+c.sourceToTarget.sections.length+c.targetToSource.sections.length,0),0)},
    safety:{databaseMutationPerformed:false,adjudicationRegisterModified:false,stateDecisionsChanged:false,lgaDecisionsChanged:false,mappingsApproved:false,canonicalGeographyModified:false,serviceZonesModified:false},
    items:sections,
  };
}


export function summarizeNigeriaPolygonBoundaryLocalization(report) {
  if(report?.reportType!=="NIGERIA_PRIORITY_STATE_BOUNDARY_DISCREPANCY_LOCALIZATION"||!Array.isArray(report.items)){
    throw new Error("A valid Nigeria polygon-boundary localization report is required.");
  }
  const items=report.items.map(item=>({
    state:item.state,
    sourceFeatureCounts:{...item.sourceFeatureCounts},
    osgofTopology:{
      dissolveMethod:item.osgofTopology.dissolveMethod,
      candidateEdgeCount:item.osgofTopology.candidateEdgeCount,
      repeatedSharedEdgeCount:item.osgofTopology.repeatedSharedEdgeCount,
      possibleInternalEdgeCount:item.osgofTopology.possibleInternalEdgeCount,
      externalBoundaryCandidateCount:item.osgofTopology.externalBoundaryCandidateCount,
      possibleInternalEdges:item.osgofTopology.possibleInternalEdges.map(edge=>({...edge})),
      interpretation:item.osgofTopology.interpretation,
    },
    comparisons:Object.fromEntries(Object.entries(item.comparisons).map(([key,value])=>[key,{
      source:value.source,target:value.target,thresholdMeters:value.thresholdMeters,
      sourceToTarget:{
        sampleCount:value.sourceToTarget.sampleCount,
        exceedanceSampleCount:value.sourceToTarget.exceedanceSampleCount,
        maximumDeviationMeters:value.sourceToTarget.maximumDeviationMeters,
        sectionCount:value.sourceToTarget.sections.length,
      },
      targetToSource:{
        sampleCount:value.targetToSource.sampleCount,
        exceedanceSampleCount:value.targetToSource.exceedanceSampleCount,
        maximumDeviationMeters:value.targetToSource.maximumDeviationMeters,
        sectionCount:value.targetToSource.sections.length,
      },
    }])),
    reviewStatus:item.reviewStatus,
  }));
  return {
    reportType:"NIGERIA_STATE_BOUNDARY_LOCALIZATION_SUMMARY",
    schemaVersion:1,detailLevel:"COMPACT_SUMMARY",generatedAt:report.generatedAt,outcome:report.outcome,
    method:report.method,sourceIndependence:report.sourceIndependence,
    priorityStates:report.priorityStates,
    stateInventory:ALL_NIGERIA_STATES,
    processedStates:items.map(item=>item.state),
    completeInventory:items.length===ALL_NIGERIA_STATES.length&&ALL_NIGERIA_STATES.every(state=>items.some(item=>keyOf(item.state)===keyOf(state))),
    counts:{
      states:items.length,
      localizedSections:items.reduce((total,item)=>total+Object.values(item.comparisons).reduce((sum,comparison)=>sum+comparison.sourceToTarget.sectionCount+comparison.targetToSource.sectionCount,0),0),
      possibleInternalEdges:items.reduce((total,item)=>total+item.osgofTopology.possibleInternalEdgeCount,0),
    },
    safety:report.safety,items,
    limitations:[
      "This is a compact index of sampled boundary diagnostics, not a polygon overlay or legal boundary determination.",
      "A low deviation does not establish source independence, authority, canonical identity or correctness.",
      "Every State remains pending human geometry and lineage review.",
    ],
  };
}
