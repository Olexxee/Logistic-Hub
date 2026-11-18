#!/usr/bin/env python3
"""Build a per-candidate Sentinel-2 SCL observation evidence layer for Lagos."""
from __future__ import annotations
import argparse, json
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse
import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.enums import Resampling
from rasterio.warp import reproject
from rasterio.features import rasterize
from rasterio.windows import Window, from_bounds
from shapely.geometry import shape
from shapely.ops import transform as shapely_transform, unary_union

STATE_CODE = "LA"
SCL_INVALID = {0, 1, 3, 8, 9, 10, 11}
SCL_LABELS = {0:"no_data",1:"saturated_defective",2:"dark_area",3:"cloud_shadow",4:"vegetation",5:"bare_soil",6:"water",7:"unclassified",8:"cloud_medium_probability",9:"cloud_high_probability",10:"thin_cirrus",11:"snow_ice"}
VALID_CLASSES = (2, 4, 5, 6, 7)
SEASON_KIND = {"dry_2023_2024":"dry","wet_2023":"wet","dry_2024_2025":"dry","wet_2024":"wet","dry_2025_2026":"dry","wet_2025":"wet","wet_2026":"wet"}

def asset_url(href):
    if href.startswith("s3://"):
        parsed = urlparse(href)
        return f"https://{parsed.netloc}.s3.af-south-1.amazonaws.com/{parsed.path.lstrip('/')}"
    return href

def load_lagos_inputs(residual_path, candidates_path):
    residual = json.loads(residual_path.read_text(encoding="utf-8"))
    candidates = json.loads(candidates_path.read_text(encoding="utf-8"))
    residual_features = [f for f in residual.get("features",[]) if (f.get("properties") or {}).get("stateSourceCode")==STATE_CODE]
    candidate_features = [f for f in candidates.get("features",[]) if (f.get("properties") or {}).get("stateSourceCode")==STATE_CODE]
    if not residual_features or not candidate_features:
        raise ValueError("Lagos residual and candidate features are required")
    return unary_union([shape(f["geometry"]) for f in residual_features]), candidate_features

def _window_for_bounds(dataset, bounds):
    window = from_bounds(*bounds, transform=dataset.transform).round_offsets().round_lengths()
    return window.intersection(Window(0,0,dataset.width,dataset.height))

def _class_counts(labels, scl, feature_count):
    return {code: np.bincount(labels[(labels>0)&(scl==code)], minlength=feature_count+1)[1:] for code in range(12)}

def analyse_scene(scene, candidate_features, accumulators):
    assets = scene.get("assets") or {}
    if not assets.get("red") or not assets.get("scl"):
        raise ValueError(f"Scene {scene.get('id')} is missing red or SCL asset")
    red_url, scl_url = asset_url(assets["red"]["href"]), asset_url(assets["scl"]["href"])
    with rasterio.Env(AWS_NO_SIGN_REQUEST="YES", AWS_REGION="af-south-1", AWS_S3_ENDPOINT="s3.af-south-1.amazonaws.com", GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_MULTIRANGE="YES"):
        with rasterio.open(red_url) as red, rasterio.open(scl_url) as scl_ds:
            to_raster = Transformer.from_crs("EPSG:4326",red.crs,always_xy=True).transform
            aoi_raster = shapely_transform(to_raster,accumulators["aoi"])
            bounds = aoi_raster.bounds
            window = _window_for_bounds(red,bounds)
            if window.width<=0 or window.height<=0: raise ValueError(f"Scene {scene['id']} has no raster window for Lagos AOI")
            target_transform = red.window_transform(window)
            height,width = int(window.height),int(window.width)
            scl_window = _window_for_bounds(scl_ds,bounds)
            if scl_window.width<=0 or scl_window.height<=0: raise ValueError(f"Scene {scene['id']} has no SCL window for Lagos AOI")
            source_scl = scl_ds.read(1,window=scl_window)
            target_scl = np.zeros((height,width),dtype=np.uint8)
            reproject(source=source_scl,destination=target_scl,src_transform=scl_ds.window_transform(scl_window),src_crs=scl_ds.crs,dst_transform=target_transform,dst_crs=red.crs,resampling=Resampling.nearest,src_nodata=0,dst_nodata=0)
            geometries = [(shapely_transform(to_raster,shape(f["geometry"])),i) for i,f in enumerate(candidate_features,1)]
            labels = rasterize(geometries,out_shape=(height,width),transform=target_transform,fill=0,dtype="int32",all_touched=False)
            pixel_counts = np.bincount(labels[labels>0],minlength=len(candidate_features)+1)[1:]
            counts = _class_counts(labels,target_scl,len(candidate_features))
            valid_mask = ~np.isin(target_scl,tuple(SCL_INVALID))
            valid_labels = labels[(labels>0)&valid_mask]
            valid_by_feature = np.bincount(valid_labels,minlength=len(candidate_features)+1)[1:]
            accumulators["pixel_counts"] = np.maximum(accumulators["pixel_counts"],pixel_counts)
            accumulators["valid_samples"] += valid_by_feature
            for code,values in counts.items(): accumulators["class_samples"][code] += values
            season = scene.get("seasonKey","unknown")
            data = accumulators["seasons"].setdefault(season,{"kind":SEASON_KIND.get(season,"unknown"),"sceneCount":0,"validSamples":np.zeros(len(candidate_features),dtype=np.int64),"classSamples":{c:np.zeros(len(candidate_features),dtype=np.int64) for c in range(12)}})
            data["sceneCount"] += 1
            data["validSamples"] += valid_by_feature
            for code,values in counts.items(): data["classSamples"][code] += values

def pct(n,d): return round(100.0*n/d,2) if d else None

def build_output(manifest,aoi,candidate_features):
    scenes = [{**scene,"seasonKey":season["key"]} for season in manifest.get("seasonWindows",[]) for scene in season.get("selectedScenes",[])]
    if not scenes: raise ValueError("Scene manifest contains no selected scenes")
    count=len(candidate_features)
    acc={"aoi":aoi,"pixel_counts":np.zeros(count,dtype=np.int64),"valid_samples":np.zeros(count,dtype=np.int64),"class_samples":{c:np.zeros(count,dtype=np.int64) for c in range(12)},"seasons":{}}
    for scene in scenes: analyse_scene(scene,candidate_features,acc)
    output=[]
    for i,source in enumerate(candidate_features):
        props=dict(source.get("properties") or {})
        grid_pixels=int(acc["pixel_counts"][i]); valid=int(acc["valid_samples"][i])
        classes={SCL_LABELS[c]:int(acc["class_samples"][c][i]) for c in range(12)}
        class_total=sum(classes[SCL_LABELS[c]] for c in VALID_CLASSES)
        seasonal={}
        for key,data in sorted(acc["seasons"].items()):
            sc={SCL_LABELS[c]:int(data["classSamples"][c][i]) for c in VALID_CLASSES}
            total=sum(sc.values())
            seasonal[key]={"kind":data["kind"],"sceneCount":data["sceneCount"],"validPixelObservations":int(data["validSamples"][i]),"waterSharePct":pct(sc["water"],total),"vegetationSharePct":pct(sc["vegetation"],total),"bareSoilSharePct":pct(sc["bare_soil"],total)}
        props.update({"candidateId":f"LA-{i+1:04d}","sentinel2SceneCount":len(scenes),"sentinel2GridPixelCount":grid_pixels,"sentinel2ValidPixelObservations":valid,"sentinel2ValidObservationCoveragePct":pct(valid,grid_pixels*len(scenes)),"sentinel2WaterSharePct":pct(classes["water"],class_total),"sentinel2VegetationSharePct":pct(classes["vegetation"],class_total),"sentinel2BareSoilSharePct":pct(classes["bare_soil"],class_total),"sentinel2DarkAreaSharePct":pct(classes["dark_area"],class_total),"sentinel2UnclassifiedSharePct":pct(classes["unclassified"],class_total),"sentinel2ClassPixelObservations":classes,"sentinel2SeasonalEvidence":seasonal,"sentinel2Interpretation":"OBSERVATION_EVIDENCE_ONLY","notConfirmedAdministrativeGap":True})
        output.append({"type":"Feature","properties":props,"geometry":source["geometry"]})
    summary={"schemaVersion":"1.0.0","generatedAt":datetime.now(timezone.utc).isoformat(),"source":{"provider":"Digital Earth Africa","collection":"s2_l2a_c1","asset":"Sentinel-2 Level-2A Scene Classification Layer (SCL)","sclResolutionMetres":20,"analysisGrid":"10m Sentinel-2 red-band grid; SCL nearest-neighbour resampled","awsRegion":"af-south-1","cloudMaskClasses":sorted(SCL_INVALID),"validObservationClasses":list(VALID_CLASSES),"sceneCount":len(scenes),"sceneIds":[s["id"] for s in scenes]},"inputProvenance":{"residualSha256":manifest["inputs"]["residualSha256"],"candidateSha256":manifest["inputs"]["candidateSha256"],"sceneManifestGeneratedAt":manifest["generatedAt"]},"candidateCount":count,"candidateFeaturesWithRasterSamples":int(np.count_nonzero(acc["pixel_counts"])),"coverageCertified":False,"administrativeBoundaryValidated":False,"landCoverClassificationPerformed":False,"interpretation":"SCL observations are evidence about scene pixels only. They do not establish land ownership, administrative boundaries, or a missing LGA."}
    return {"type":"FeatureCollection","name":"Lagos Sentinel-2 observation evidence","features":output},summary

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest",type=Path,default=Path("artifacts/sentinel2-lagos/sentinel2-scene-manifest.json"))
    parser.add_argument("--residual",type=Path,default=Path("artifacts/exact-overlay/nigeria-lga-residual-geometries.geojson"))
    parser.add_argument("--candidates",type=Path,default=Path("artifacts/exact-overlay/nigeria-lga-non-water-review-candidates.geojson"))
    parser.add_argument("--output-dir",type=Path,default=Path("artifacts/sentinel2-lagos/observation-map"))
    args=parser.parse_args()
    for path in (args.manifest,args.residual,args.candidates):
        if not path.is_file(): raise SystemExit(f"Required input is missing: {path}")
    manifest=json.loads(args.manifest.read_text(encoding="utf-8"))
    aoi,candidates=load_lagos_inputs(args.residual,args.candidates)
    geojson,summary=build_output(manifest,aoi,candidates)
    args.output_dir.mkdir(parents=True,exist_ok=True)
    (args.output_dir/"lagos-sentinel2-observation-evidence.geojson").write_text(json.dumps(geojson,separators=(",",":"))+"\n",encoding="utf-8")
    (args.output_dir/"lagos-sentinel2-observation-summary.json").write_text(json.dumps(summary,indent=2)+"\n",encoding="utf-8")
    print(json.dumps({"status":"SUCCESS","candidateCount":summary["candidateCount"],"candidateFeaturesWithRasterSamples":summary["candidateFeaturesWithRasterSamples"],"sceneCount":summary["source"]["sceneCount"],"coverageCertified":False},indent=2))

if __name__=="__main__": main()
