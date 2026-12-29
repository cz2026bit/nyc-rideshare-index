from __future__ import annotations

from pathlib import Path
from typing import Dict, List, Tuple

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
RAW_DIR = DATA_DIR / "raw"
GEO_DIR = DATA_DIR / "geo"
WEATHER_DIR = DATA_DIR / "weather"
MONTHLY_DIR = DATA_DIR / "monthly"
PROCESSED_DIR = DATA_DIR / "processed"
WEB_PUBLIC_DATA_DIR = BASE_DIR.parent / "web" / "public" / "data"

for d in (RAW_DIR, GEO_DIR, WEATHER_DIR, MONTHLY_DIR, PROCESSED_DIR, WEB_PUBLIC_DATA_DIR):
    d.mkdir(parents=True, exist_ok=True)


def generate_months(start_ym: str = "2023-11", end_ym: str = "2026-10") -> List[str]:
    sy, sm = map(int, start_ym.split("-"))
    ey, em = map(int, end_ym.split("-"))
    months: List[str] = []
    y, m = sy, sm
    while (y, m) <= (ey, em):
        months.append(f"{y:04d}-{m:02d}")
        m += 1
        if m > 12:
            m = 1
            y += 1
    return months


ALL_MONTHS: List[str] = generate_months("2023-11", "2026-10")

# Exact TLC HVFHV license codes
VENDORS: Dict[str, str] = {
    "HV0003": "uber",
    "HV0005": "lyft",
}

# Business day shift definition (hours in America/New_York local time)
# morning: 05:00-11:59, afternoon: 12:00-17:59, evening: 18:00-04:59 (next day assigned to prev business day)
SHIFT_DEFS = [
    {"id": "morning", "label": "早班", "en": "Morning", "range": "05:00–12:00", "hours": [5, 6, 7, 8, 9, 10, 11]},
    {"id": "afternoon", "label": "午班", "en": "Afternoon", "range": "12:00–18:00", "hours": [12, 13, 14, 15, 16, 17]},
    {"id": "evening", "label": "晚班", "en": "Evening/Night", "range": "18:00–05:00", "hours": [18, 19, 20, 21, 22, 23, 0, 1, 2, 3, 4]},
]

SLOT_DEFS = [
    {"id": "early", "label": "清晨", "range": "05:00–07:00", "hours": [5, 6]},
    {"id": "am_rush", "label": "早高峰", "range": "07:00–10:00", "hours": [7, 8, 9]},
    {"id": "midday", "label": "午间", "range": "10:00–15:00", "hours": [10, 11, 12, 13, 14]},
    {"id": "pm_rush", "label": "晚高峰", "range": "15:00–19:00", "hours": [15, 16, 17, 18]},
    {"id": "night", "label": "夜间", "range": "19:00–23:00", "hours": [19, 20, 21, 22]},
    {"id": "late_night", "label": "深夜", "range": "23:00–05:00", "hours": [23, 0, 1, 2, 3, 4]},
]

# Policy milestones (verified NYC TLC / MTA dates)
POLICY_MILESTONES = [
    {
        "date": "2024-03-01",
        "id": "pay_2024",
        "label": "TLC 费率 +3.49%",
        "desc": "2024-03-01 生效：TLC 年度最低工资 CPI 通胀调整 +3.49%",
        "color": "#60a5fa",
        "mult": 1.0349,
    },
    {
        "date": "2025-01-05",
        "id": "cbd_pricing",
        "label": "曼哈顿拥堵费上线",
        "desc": "60 街以南 CBD 拥堵费实施（HVFHV 每单 $1.50 cbd_congestion_fee，乘客承担）",
        "color": "#f59e0b",
        "mult": 1.0,
    },
    {
        "date": "2025-08-01",
        "id": "pay_2025",
        "label": "TLC 调薪 +5% & 反锁号",
        "desc": "2025-06-25 通过、2025-08-01 生效：最低工资上调 5%，限制平台突发锁号",
        "color": "#10b981",
        "mult": 1.05,
    },
    {
        "date": "2026-03-01",
        "id": "pay_2026",
        "label": "TLC 费率 +3.36%",
        "desc": "2026-03-01 生效：TLC 年度最低时薪基准上调 3.36%",
        "color": "#8b5cf6",
        "mult": 1.0336,
    },
]


def pay_deflator(date_str: str) -> float:
    """Statutory TLC minimum pay rate multiplier relative to late-2023 baseline."""
    m = 1.0
    if date_str >= "2024-03-01":
        m *= 1.0349
    if date_str >= "2025-08-01":
        m *= 1.05
    if date_str >= "2026-03-01":
        m *= 1.0336
    return m

# Macro regions tailored for NYC rideshare drivers (18 practical regions + citywide)
MACRO_REGIONS: List[Dict[str, str]] = [
    {"id": "jfk", "name": "肯尼迪机场", "en": "JFK Airport", "borough": "Airports", "color": "#f59e0b"},
    {"id": "lga", "name": "拉瓜迪亚机场", "en": "LGA Airport", "borough": "Airports", "color": "#fbbf24"},
    {"id": "ewr", "name": "纽瓦克机场", "en": "EWR Airport", "borough": "Airports", "color": "#f97316"},
    {"id": "mn_midtown", "name": "曼哈顿中城核心", "en": "Midtown Core", "borough": "Manhattan", "color": "#38bdf8"},
    {"id": "mn_fidi", "name": "曼哈顿下城/金融区", "en": "FiDi / Lower MN", "borough": "Manhattan", "color": "#0ea5e9"},
    {"id": "mn_soho_ev", "name": "SoHo/下东城/东村", "en": "SoHo / LES / EV", "borough": "Manhattan", "color": "#06b6d4"},
    {"id": "mn_wv_chelsea", "name": "西村/切尔西/哈德逊", "en": "Chelsea / West Village", "borough": "Manhattan", "color": "#14b8a6"},
    {"id": "mn_ues", "name": "曼哈顿上东区", "en": "Upper East Side", "borough": "Manhattan", "color": "#2dd4bf"},
    {"id": "mn_uws", "name": "曼哈顿上西区", "en": "Upper West Side", "borough": "Manhattan", "color": "#60a5fa"},
    {"id": "mn_harlem", "name": "哈林/上曼哈顿", "en": "Harlem / Upper MN", "borough": "Manhattan", "color": "#818cf8"},
    {"id": "bk_north", "name": "威廉斯堡/绿点", "en": "Williamsburg / Greenpoint", "borough": "Brooklyn", "color": "#a78bfa"},
    {"id": "bk_downtown", "name": "布鲁克林市中心/公园坡", "en": "Downtown BK / Park Slope", "borough": "Brooklyn", "color": "#c084fc"},
    {"id": "bk_central", "name": "布鲁克林中部", "en": "Central Brooklyn", "borough": "Brooklyn", "color": "#e879f9"},
    {"id": "bk_south", "name": "布鲁克林南部/沿海", "en": "South Brooklyn", "borough": "Brooklyn", "color": "#f472b6"},
    {"id": "qn_west", "name": "LIC/阿斯托里亚", "en": "LIC / Astoria", "borough": "Queens", "color": "#34d399"},
    {"id": "qn_central", "name": "法拉盛/皇后区中部", "en": "Flushing / Central QN", "borough": "Queens", "color": "#10b981"},
    {"id": "qn_east", "name": "皇后区东/南部", "en": "East / South Queens", "borough": "Queens", "color": "#4ade80"},
    {"id": "bx_all", "name": "布朗克斯", "en": "The Bronx", "borough": "Bronx", "color": "#fb7185"},
    {"id": "si_all", "name": "史泰登岛", "en": "Staten Island", "borough": "Staten Island", "color": "#94a3b8"},
]

# Explicit LocationID -> macro_region mapping (verified against TLC taxi_zone_lookup.csv)
# Manhattan CBD (south of 60th St, for congestion pricing analysis)
MANHATTAN_CBD_IDS = {
    4, 12, 13, 45, 48, 50, 68, 79, 87, 88, 90, 100, 107, 113, 114, 125,
    137, 144, 148, 158, 161, 162, 163, 164, 170, 186, 209, 211, 224,
    229, 230, 231, 232, 233, 234, 246, 249, 261,
}

EXPLICIT_ZONE_TO_REGION: Dict[int, str] = {
    # Airports
    132: "jfk",
    138: "lga",
    1: "ewr",
    # Manhattan - Midtown Core
    48: "mn_midtown", 50: "mn_midtown", 100: "mn_midtown", 137: "mn_midtown",
    161: "mn_midtown", 162: "mn_midtown", 163: "mn_midtown", 164: "mn_midtown",
    170: "mn_midtown", 186: "mn_midtown", 229: "mn_midtown", 230: "mn_midtown",
    233: "mn_midtown",
    # Manhattan - FiDi / Lower Manhattan / TriBeCa
    12: "mn_fidi", 13: "mn_fidi", 87: "mn_fidi", 88: "mn_fidi",
    103: "mn_fidi", 104: "mn_fidi", 105: "mn_fidi", 209: "mn_fidi",
    231: "mn_fidi", 261: "mn_fidi",
    # Manhattan - SoHo / LES / East Village / Chinatown
    4: "mn_soho_ev", 45: "mn_soho_ev", 79: "mn_soho_ev", 125: "mn_soho_ev",
    144: "mn_soho_ev", 148: "mn_soho_ev", 211: "mn_soho_ev", 224: "mn_soho_ev",
    232: "mn_soho_ev",
    # Manhattan - Chelsea / West Village / Union Sq / Flatiron / Gramercy
    68: "mn_wv_chelsea", 90: "mn_wv_chelsea", 107: "mn_wv_chelsea",
    113: "mn_wv_chelsea", 114: "mn_wv_chelsea", 158: "mn_wv_chelsea",
    234: "mn_wv_chelsea", 246: "mn_wv_chelsea", 249: "mn_wv_chelsea",
    # Manhattan - Upper East Side
    140: "mn_ues", 141: "mn_ues", 236: "mn_ues", 237: "mn_ues",
    262: "mn_ues", 263: "mn_ues",
    # Manhattan - Upper West Side + Central Park
    24: "mn_uws", 43: "mn_uws", 142: "mn_uws", 143: "mn_uws",
    151: "mn_uws", 238: "mn_uws", 239: "mn_uws",
    # Manhattan - Harlem / Washington Heights / Inwood / Islands
    41: "mn_harlem", 42: "mn_harlem", 74: "mn_harlem", 75: "mn_harlem",
    116: "mn_harlem", 120: "mn_harlem", 127: "mn_harlem", 128: "mn_harlem",
    152: "mn_harlem", 153: "mn_harlem", 166: "mn_harlem", 194: "mn_harlem",
    202: "mn_harlem", 243: "mn_harlem", 244: "mn_harlem",
    # Brooklyn - Williamsburg / Greenpoint
    80: "bk_north", 112: "bk_north", 217: "bk_north", 255: "bk_north", 256: "bk_north",
    # Brooklyn - Downtown BK / DUMBO / Park Slope / Brownstone BK
    25: "bk_downtown", 33: "bk_downtown", 34: "bk_downtown", 40: "bk_downtown",
    49: "bk_downtown", 52: "bk_downtown", 54: "bk_downtown", 65: "bk_downtown",
    66: "bk_downtown", 97: "bk_downtown", 106: "bk_downtown", 181: "bk_downtown",
    189: "bk_downtown", 190: "bk_downtown", 195: "bk_downtown", 257: "bk_downtown",
    # Brooklyn - Central Brooklyn
    17: "bk_central", 35: "bk_central", 36: "bk_central", 37: "bk_central",
    61: "bk_central", 62: "bk_central", 63: "bk_central", 71: "bk_central",
    72: "bk_central", 85: "bk_central", 89: "bk_central", 133: "bk_central",
    177: "bk_central", 188: "bk_central", 225: "bk_central",
    # Queens - LIC / Astoria / Sunnyside / Woodside
    7: "qn_west", 8: "qn_west", 145: "qn_west", 146: "qn_west",
    157: "qn_west", 179: "qn_west", 193: "qn_west", 223: "qn_west",
    226: "qn_west", 260: "qn_west", 207: "qn_west",
    # Queens - Flushing / Jackson Heights / Corona / Forest Hills / Citi Field & US Open
    56: "qn_central", 57: "qn_central", 70: "qn_central", 73: "qn_central",
    82: "qn_central", 83: "qn_central", 92: "qn_central", 93: "qn_central",
    95: "qn_central", 129: "qn_central", 134: "qn_central", 135: "qn_central",
    160: "qn_central", 171: "qn_central", 173: "qn_central", 192: "qn_central",
    196: "qn_central", 198: "qn_central", 253: "qn_central",
}


def map_zone_to_region(loc_id: int, borough: str) -> str:
    if loc_id in EXPLICIT_ZONE_TO_REGION:
        return EXPLICIT_ZONE_TO_REGION[loc_id]
    b = (borough or "").strip()
    if b == "Brooklyn":
        return "bk_south"
    if b == "Queens":
        return "qn_east"
    if b == "Bronx":
        return "bx_all"
    if b == "Staten Island":
        return "si_all"
    if b == "Manhattan":
        return "mn_midtown"
    if b == "EWR":
        return "ewr"
    return "qn_east"


def get_zone_lookup() -> List[Dict]:
    import csv
    rows = []
    with open(GEO_DIR / "taxi_zone_lookup.csv", newline="", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            lid = int(r["LocationID"])
            if lid in (264, 265):
                continue
            borough = r["Borough"]
            zone = r["Zone"]
            region = map_zone_to_region(lid, borough)
            rows.append({
                "id": lid,
                "name": zone,
                "borough": borough,
                "region": region,
                "is_cbd": lid in MANHATTAN_CBD_IDS,
                "is_airport": lid in (1, 132, 138),
                "service_zone": r["service_zone"],
            })
    return rows


# Default weight presets for the earnings index (summing to 1.0)
WEIGHT_PRESETS = {
    "balanced": {
        "label": "均衡综合",
        "desc": "兼顾单量热度、在途时薪、每英里收益、回程接单率与小费",
        "weights": {"demand": 0.30, "pay_hr": 0.25, "pay_mile": 0.15, "backhaul": 0.10, "tip": 0.10, "efficiency": 0.10},
    },
    "volume": {
        "label": "冲单跑量",
        "desc": "追求派单密、少空等、落点易接下一单",
        "weights": {"demand": 0.45, "pay_hr": 0.15, "pay_mile": 0.05, "backhaul": 0.20, "tip": 0.05, "efficiency": 0.10},
    },
    "high_fare": {
        "label": "高价机场",
        "desc": "偏好高时薪、高每英里单价与高小费（机场/长途）",
        "weights": {"demand": 0.12, "pay_hr": 0.35, "pay_mile": 0.25, "backhaul": 0.05, "tip": 0.18, "efficiency": 0.05},
    },
    "smooth": {
        "label": "轻松少堵",
        "desc": "重视车速顺畅与周转效率，避开极度拥堵街区",
        "weights": {"demand": 0.18, "pay_hr": 0.22, "pay_mile": 0.15, "backhaul": 0.10, "tip": 0.05, "efficiency": 0.30},
    },
}

# Weather coordinates for Open-Meteo archive API
WEATHER_POINTS: List[Tuple[str, float, float]] = [
    ("midtown", 40.7580, -73.9855),
    ("jfk", 40.6413, -73.7781),
]
