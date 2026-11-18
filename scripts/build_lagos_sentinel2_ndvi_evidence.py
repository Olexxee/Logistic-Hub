#!/usr/bin/env python3
"""Attach cloud-masked Sentinel-2 NDVI observations to Lagos candidate features."""
from __future__ import annotations
import argparse,json
from datetime import datetime,timezone
from pathlib import Path
from urllib.parse import urlparse
import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.enums import Resampling
from rasterio.features import rasterize
from rasterio.warp import reproject
from rasterio.windows import Window,from_bounds
from shapely.geometry import shape
from shapely.ops import transform as project_geometry,unary_union

SCL_INVALID={0,1,3,8,9,10,11}

def asset_url(href):
    if href.startswith("s3://"):
        p=urlparse(href)
        return f"https://{p.netloc}.s3.af-south-1.amazonaws.com/{p.path.lstrip('/')}"
    return href

def ndvi_array(red,nir,valid_mask):
    red=np.asarray(red,dtype=np.float32); nir=np.asarray(nir,dtype=np.float32)
    den=nir+red
    valid=np.asarray(valid_mask,dtype=bool)&np.isfinite(red)&np.isfinite(nir)&(den>0)
    out=np.full(red.shape,np.nan,dtype=np.float32)
    np.divide(nir-red,den,out=out,where=valid)
    out[~np.isfinite(out)]=np.nan
    return out

def _window(ds,bounds):
    return from_bounds(*bounds,transform=ds.transform).round_offsets().round_lengths().intersection(Window(0,0,ds.width,ds.height))

def _sum_count(labels,values,n):
    mask=(labels>0)&np.isfinite(values)
    ids=labels[mask]; vals=values[mask]
    return (np.bincount(ids,weights=vals,minlength=n+1)[1:],
            np.bincount(ids,minlength=n+1)[1:])

def analyse_scene(scene,features,total,seasonal):
    assets=scene.get("assets") or {}
    missing=[k for k in ("red","nir","scl") if not assets.get(k)]
    if missing: raise ValueError(f"Scene {scene.get('id')} missing assets: {', '.join(missing)}")
    with rasterio.Env(AWS_NO_SIGN_REQUEST="YES",AWS_REGION="af-south-1",AWS_S3_ENDPOINT="s3.af-south-1.amazonaws.com",GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",GDAL_HTTP_MULTIRANGE="YES"):
        with rasterio.open(asset_url(assets["red"]["href"])) as red_ds, rasterio.open(asset_url(assets["nir"]["href"])) as nir_ds, rasterio.open(asset_url(assets["scl"]["href"])) as scl_ds:
            to_grid=Transformer.from_crs("EPSG:4326",red_ds.crs,always_xy=True).transform
            geoms=[(project_geometry(to_grid,shape(f["geometry"])),i) for i,f in enumerate(features,1)]
            bounds=unary_union([g for g,_ in geoms]).bounds
            win=_window(red_ds,bounds)
            if win.width<=0 or win.height<=0: raise ValueError(f"Scene {scene['id']} has no red-band overlap with candidate AOI")
            transform=red_ds.window_transform(win); h,w=int(win.height),int(win.width)
            red=red_ds.read(1,window=win,masked=True).filled(np.nan).astype(np.float32)
            nir_win=_window(nir_ds,bounds)
            if nir_win.width<=0 or nir_win.height<=0: raise ValueError(f"Scene {scene['id']} NIR band does not overlap candidate AOI")
            nir_src=nir_ds.read(1,window=nir_win,masked=True).filled(np.nan).astype(np.float32)
            nir=np.full((h,w),np.nan,dtype=np.float32)
            reproject(source=nir_src,destination=nir,src_transform=nir_ds.window_transform(nir_win),src_crs=nir_ds.crs,dst_transform=transform,dst_crs=red_ds.crs,resampling=Resampling.bilinear,src_nodata=np.nan,dst_nodata=np.nan)
            scl_win=_window(scl_ds,bounds)
            if scl_win.width<=0 or scl_win.height<=0: raise ValueError(f"Scene {scene['id']} SCL does not overlap candidate AOI")
            scl_src=scl_ds.read(1,window=scl_win)
            scl=np.zeros((h,w),dtype=np.uint8)
            reproject(source=scl_src,destination=scl,src_transform=scl_ds.window_transform(scl_win),src_crs=scl_ds.crs,dst_transform=transform,dst_crs=red_ds.crs,resampling=Resampling.nearest,src_nodata=0,dst_nodata=0)
            labels=rasterize(geoms,out_shape=(h,w),transform=transform,fill=0,dtype="int32",all_touched=False)
            ndvi=ndvi_array(red,nir,~np.isin(scl,tuple(SCL_INVALID)))
            sums,counts=_sum_count(labels,ndvi,len(features))
            total["sum"]+=sums; total["count"]+=counts
            key=scene.get("seasonKey","unknown")
            s=seasonal.setdefault(key,{"sum":np.zeros(len(features),dtype=np.float64),"count":np.zeros(len(features),dtype=np.int64),"sceneCount":0})
            s["sum"]+=sums; s["count"]+=counts; s["sceneCount"]+=1

def enrich(map_path,manifest_path,out_path,summary_path):
    fc=json.loads(map_path.read_text(encoding="utf-8")); manifest=json.loads(manifest_path.read_text(encoding="utf-8"))
    features=fc.get("features",[])
    scenes=[{**scene,"seasonKey":season["key"]} for season in manifest.get("seasonWindows",[]) for scene in season.get("selectedScenes",[])]
    if not features or not scenes: raise ValueError("Observation map and selected Sentinel-2 scenes are required")
    n=len(features); total={"sum":np.zeros(n,dtype=np.float64),"count":np.zeros(n,dtype=np.int64)}; seasonal={}
    for scene in scenes: analyse_scene(scene,features,total,seasonal)
    for i,f in enumerate(features):
        p=f.setdefault("properties",{}); count=int(total["count"][i])
        p["sentinel2NdviMean"]=round(float(total["sum"][i]/count),4) if count else None
        p["sentinel2NdviObservationCount"]=count
        p["sentinel2NdviSeasonalMean"]={k:{"kind":"dry" if k.startswith("dry") else "wet" if k.startswith("wet") else "unknown","sceneCount":s["sceneCount"],"observationCount":int(s["count"][i]),"mean":round(float(s["sum"][i]/s["count"][i]),4) if s["count"][i] else None} for k,s in sorted(seasonal.items())}
        p["sentinel2NdviInterpretation"]="SPECTRAL_INDEX_EVIDENCE_ONLY"
    summary={"schemaVersion":"1.0.0","generatedAt":datetime.now(timezone.utc).isoformat(),"source":{"provider":"Digital Earth Africa","collection":"s2_l2a_c1","bands":{"red":"B04 10m","nir":"B08 10m","scl":"SCL 20m nearest-neighbour resampled"},"index":"NDVI=(B08-B04)/(B08+B04)","cloudMaskClasses":sorted(SCL_INVALID),"sceneCount":len(scenes),"sceneIds":[s["id"] for s in scenes]},"candidateCount":n,"featuresWithNdviObservations":int(np.count_nonzero(total["count"])),"coverageCertified":False,"administrativeBoundaryValidated":False,"landCoverClassificationPerformed":False,"interpretation":"NDVI is a spectral vegetation indicator, not a land-cover classification or administrative boundary test. Mixed pixels, season, soil, water, atmospheric correction and observation coverage affect values."}
    out_path.parent.mkdir(parents=True,exist_ok=True); summary_path.parent.mkdir(parents=True,exist_ok=True)
    out_path.write_text(json.dumps(fc,separators=(",",":"))+"\n",encoding="utf-8")
    summary_path.write_text(json.dumps(summary,indent=2)+"\n",encoding="utf-8")
    print(json.dumps({"status":"SUCCESS","candidateCount":n,"featuresWithNdviObservations":summary["featuresWithNdviObservations"],"sceneCount":len(scenes),"coverageCertified":False},indent=2))

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--map",type=Path,default=Path("artifacts/sentinel2-lagos/observation-map/lagos-sentinel2-observation-evidence.geojson"))
    p.add_argument("--manifest",type=Path,default=Path("artifacts/sentinel2-lagos/sentinel2-scene-manifest.json"))
    p.add_argument("--output",type=Path,default=Path("artifacts/sentinel2-lagos/observation-map/lagos-sentinel2-ndvi-evidence.geojson"))
    p.add_argument("--summary",type=Path,default=Path("artifacts/sentinel2-lagos/observation-map/lagos-sentinel2-ndvi-summary.json"))
    a=p.parse_args()
    for path in (a.map,a.manifest):
        if not path.is_file(): raise SystemExit(f"Required input is missing: {path}")
    enrich(a.map,a.manifest,a.output,a.summary)
if __name__=="__main__": main()
