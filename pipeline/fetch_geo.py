"""Convert official TLC taxi_zones shapefile (EPSG:2263) to simplified WGS84 GeoJSON."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, List

import shapefile
from pyproj import Transformer
from shapely.geometry import mapping, shape
from shapely.ops import transform

from config import GEO_DIR, WEB_PUBLIC_DATA_DIR, get_zone_lookup


def main() -> None:
    shp_candidates = list((GEO_DIR / "shp").rglob("taxi_zones.shp"))
    if not shp_candidates:
        raise FileNotFoundError("taxi_zones.shp not found under data/geo/shp")
    shp_path = shp_candidates[0]

    zone_meta = {z["id"]: z for z in get_zone_lookup()}
    sf = shapefile.Reader(str(shp_path))

    # Official TLC shapefile uses NAD83 / New York Long Island (ftUS) = EPSG:2263
    transformer = Transformer.from_crs("EPSG:2263", "EPSG:4326", always_xy=True)

    features: List[Dict[str, Any]] = []
    seen_ids = set()
    # Union geometry per LocationID (in case a zone has multiple shapefile records)
    from shapely.ops import unary_union

    geoms_by_id: Dict[int, list] = {}
    for sr in sf.shapeRecords():
        rec = sr.record.as_dict()
        lid = int(rec.get("LocationID") or rec.get("OBJECTID"))
        if lid not in zone_meta:
            continue
        geom_proj = shape(sr.shape.__geo_interface__)
        if not geom_proj.is_valid:
            geom_proj = geom_proj.buffer(0)
        # Simplify in feet (~120 ft ~ 36 m) for crisp yet compact polygons
        geom_simp = geom_proj.simplify(120, preserve_topology=True)
        geoms_by_id.setdefault(lid, []).append(geom_simp)

    def round_coords(obj: Any, precision: int = 4) -> Any:
        if isinstance(obj, float):
            return round(obj, precision)
        if isinstance(obj, (list, tuple)):
            return [round_coords(x, precision) for x in obj]
        return obj

    for lid, g_list in sorted(geoms_by_id.items()):
        merged = unary_union(g_list)
        wgs84 = transform(transformer.transform, merged)
        centroid = wgs84.representative_point()
        gj = mapping(wgs84)
        gj["coordinates"] = round_coords(gj["coordinates"], 4)
        meta = zone_meta[lid]
        features.append({
            "type": "Feature",
            "properties": {
                "id": lid,
                "name": meta["name"],
                "borough": meta["borough"],
                "region": meta["region"],
                "is_cbd": meta["is_cbd"],
                "is_airport": meta["is_airport"],
                "lat": round(centroid.y, 4),
                "lng": round(centroid.x, 4),
            },
            "geometry": gj,
        })
        seen_ids.add(lid)

    out_geo = {"type": "FeatureCollection", "features": features}
    out_path = GEO_DIR / "taxi_zones.geojson"
    web_path = WEB_PUBLIC_DATA_DIR / "taxi_zones.geojson"
    raw_str = json.dumps(out_geo, separators=(",", ":"))
    out_path.write_text(raw_str, encoding="utf-8")
    web_path.write_text(raw_str, encoding="utf-8")
    print(f"Wrote {len(features)} features -> {web_path} ({len(raw_str) / 1024:.1f} KB)")

    missing = set(zone_meta.keys()) - seen_ids
    if missing:
        print(f"Note: {len(missing)} lookup IDs had no polygon: {sorted(missing)}")


if __name__ == "__main__":
    main()
