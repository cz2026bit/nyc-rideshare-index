import type { HourShard, LabData, MetaData, OverviewData, ZoneShard } from '../types';

const zoneCache = new Map<string, Promise<ZoneShard>>();
const hourCache = new Map<string, Promise<HourShard>>();

async function fetchJson<T>(url: string): Promise<T> {
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} loading ${url}`);
  }
  return resp.json() as Promise<T>;
}

const DATA_BASE = `${import.meta.env.BASE_URL}data`;

export function loadMeta(): Promise<MetaData> {
  return fetchJson<MetaData>(`${DATA_BASE}/meta.json`);
}

export function loadOverview(): Promise<OverviewData> {
  return fetchJson<OverviewData>(`${DATA_BASE}/overview.json`);
}

export function loadLab(): Promise<LabData> {
  return fetchJson<LabData>(`${DATA_BASE}/lab.json`);
}

export function loadGeoJson(): Promise<GeoJSON.FeatureCollection> {
  return fetchJson<GeoJSON.FeatureCollection>(`${DATA_BASE}/taxi_zones.geojson`);
}

export function loadZoneShard(ym: string): Promise<ZoneShard> {
  if (!zoneCache.has(ym)) {
    zoneCache.set(
      ym,
      fetchJson<ZoneShard>(`${DATA_BASE}/zones/${ym}.json`).catch((err) => {
        zoneCache.delete(ym);
        throw err;
      })
    );
  }
  return zoneCache.get(ym)!;
}

export function loadHourShard(ym: string): Promise<HourShard> {
  if (!hourCache.has(ym)) {
    hourCache.set(
      ym,
      fetchJson<HourShard>(`${DATA_BASE}/hours/${ym}.json`).catch((err) => {
        hourCache.delete(ym);
        throw err;
      })
    );
  }
  return hourCache.get(ym)!;
}
