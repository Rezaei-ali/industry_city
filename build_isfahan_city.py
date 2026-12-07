#!/usr/bin/env python3
"""Build the Isfahan Science and Research Town utility dataset.

- Uses the supplied site polygon as the authoritative boundary.
- Fetches (and caches) OpenStreetMap context around that polygon.
- Extracts and clips buildings, roads, water, parks and landmarks.
- Generates a deterministic site-specific telecom network on the road graph.
- Generates deterministic synthetic water / electricity / gas networks.
- Writes bundle.js (telecom), city_data.js and the metadata files.

Everything utility-related is synthetic.  OSM context is
(c) OpenStreetMap contributors, ODbL.
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import random
import re
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET
from collections import defaultdict, deque

BASE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(BASE, "osm_cache")
OUT_JS = os.path.join(BASE, "city_data.js")
OUT_META = os.path.join(BASE, "city_meta.json")
OUT_BUNDLE = os.path.join(BASE, "bundle.js")
OUT_TELECOM = os.path.join(BASE, "telecom_generated.json")
OUT_TELECOM_META = os.path.join(BASE, "telecom_meta.json")

# Authoritative site boundary supplied by the user (Isfahan Science and
# Research Town, Khomeini Shahr, Isfahan).
BOUNDARY = [
    [51.498415840787374, 32.71486581723187],
    [51.517115805920184, 32.722135465060575],
    [51.52039045076063, 32.716172974622154],
    [51.50169048562773, 32.708902840793],
]
BOUNDARY_CLOSED = BOUNDARY + [BOUNDARY[0]]
BOUNDARY_LONS = [p[0] for p in BOUNDARY]
BOUNDARY_LATS = [p[1] for p in BOUNDARY]
DIST_BBOX = (min(BOUNDARY_LONS), min(BOUNDARY_LATS),
             max(BOUNDARY_LONS), max(BOUNDARY_LATS))
DIST_CENTER = [51.509403, 32.715519]

# OSM download envelope: exact boundary plus a small context margin.
WEST, SOUTH, EAST, NORTH = (DIST_BBOX[0] - 0.0012, DIST_BBOX[1] - 0.0012,
                            DIST_BBOX[2] + 0.0012, DIST_BBOX[3] + 0.0012)
BBOX = (WEST, SOUTH, EAST, NORTH)
TILE = 0.0200
SEED = 20261124

NAME_FA = "شهرک علمی تحقیقاتی اصفهان"
NAME_EN = "Isfahan Science and Research Town"
DISTRICT_LABEL = "شهرک علمی تحقیقاتی اصفهان — خمینی‌شهر، اصفهان"

LANDMARK_WORDS = [
    "شهرک علمی تحقیقاتی اصفهان", "دانشگاه صنعتی اصفهان", "برج فناوری",
    "ساختمان سینا", "ساختمان ابوریحان", "ساختمان شیخ بهایی",
    "فن‌آفرینی", "مسجد", "مرکز رشد", "پارک علم و فناوری",
    "isfahan science", "isfahan university of technology", "iut",
]
LANDMARK_KEYS = [w.lower() for w in LANDMARK_WORDS]

ROAD_CLASSES = {
    "motorway", "trunk", "primary", "secondary", "tertiary",
    "unclassified", "residential", "living_street", "pedestrian", "service",
}
ROAD_WIDTH = {
    "motorway": 20, "trunk": 18, "primary": 15, "secondary": 12,
    "tertiary": 10, "unclassified": 8, "residential": 8,
    "living_street": 7, "pedestrian": 6, "service": 5,
}
UTIL_ORDER = ["telecom", "water", "electricity", "gas"]
GENERATED_UTILITIES = ["water", "electricity", "gas"]
UTIL_LABEL = {
    "telecom": "مخابرات",
    "water": "آب",
    "electricity": "برق",
    "gas": "گاز",
}
UTIL_COLOR = {
    "telecom": "#2f8cff",
    "water": "#22b8cf",
    "electricity": "#f59f00",
    "gas": "#e64980",
}
UTIL_DEPTH = {
    "telecom": (0.70, 1.20),
    "water": (1.30, 1.90),
    "electricity": (0.85, 1.35),
    "gas": (1.05, 1.55),
}
UTIL_OFFSET = {"telecom": 2.0, "water": -2.0, "electricity": 3.5, "gas": -3.5}


def h32(*parts) -> int:
    s = "|".join(str(p) for p in parts)
    return int(hashlib.md5(s.encode("utf-8")).hexdigest()[:8], 16)


def hh(*parts) -> float:
    return (h32(*parts) % 10000) / 10000.0


def local_xy(lon: float, lat: float, lon0: float, lat0: float):
    return ((lon - lon0) * 111320.0 * math.cos(math.radians(lat0)),
            (lat - lat0) * 110540.0)


def from_local_xy(x: float, y: float, lon0: float, lat0: float):
    return (lon0 + x / (111320.0 * math.cos(math.radians(lat0))),
            lat0 + y / 110540.0)


def fwd_utm(lon: float, lat: float):
    """WGS84 -> UTM zone 39N (the same series used by the runtime)."""
    a = 6378137.0
    f = 1 / 298.257223563
    n = f / (2 - f)
    k0 = 0.9996
    A = a / (1 + n) * (1 + n * n / 4 + n ** 4 / 64)
    al = [n / 2 - 2 * n * n / 3 + 5 * n ** 3 / 16,
          13 * n * n / 48 - 3 * n ** 3 / 5,
          61 * n ** 3 / 240]
    e = math.sqrt(f * (2 - f))
    p = lat * math.pi / 180
    l = (lon - 51) * math.pi / 180
    t = math.sinh(math.atanh(math.sin(p)) - e * math.atanh(e * math.sin(p)))
    x0 = math.atan2(t, math.cos(l))
    h0 = math.atanh(math.sin(l) / math.sqrt(1 + t * t))
    x, h = x0, h0
    for j in range(1, 4):
        x += al[j - 1] * math.sin(2 * j * x0) * math.cosh(2 * j * h0)
        h += al[j - 1] * math.cos(2 * j * x0) * math.sinh(2 * j * h0)
    return [500000 + k0 * A * h, k0 * A * x]


def line_length(coords):
    if len(coords) < 2:
        return 0.0
    lon0 = sum(p[0] for p in coords) / len(coords)
    lat0 = sum(p[1] for p in coords) / len(coords)
    total = 0.0
    for a, b in zip(coords, coords[1:]):
        ax, ay = local_xy(a[0], a[1], lon0, lat0)
        bx, by = local_xy(b[0], b[1], lon0, lat0)
        total += math.hypot(bx - ax, by - ay)
    return total


def ring_area(ring, lon0, lat0):
    if len(ring) < 3:
        return 0.0
    pts = [local_xy(p[0], p[1], lon0, lat0) for p in ring]
    s = 0.0
    for i in range(len(pts) - 1):
        s += pts[i][0] * pts[i + 1][1] - pts[i + 1][0] * pts[i][1]
    return abs(s) / 2.0


def ring_centroid(ring):
    if not ring:
        return (0.0, 0.0)
    n = len(ring) - (1 if ring[0] == ring[-1] else 0)
    if n <= 0:
        n = len(ring)
    return (sum(p[0] for p in ring[:n]) / n, sum(p[1] for p in ring[:n]) / n)


def parse_height(tags, bid):
    raw = tags.get("height", "")
    m = re.search(r"([0-9]+(?:\.[0-9]+)?)", raw.replace(",", "."))
    if m:
        val = float(m.group(1))
        if "ft" in raw.lower() or "feet" in raw.lower():
            val *= 0.3048
        return max(2.5, min(90.0, val))
    lv = tags.get("building:levels", "")
    m = re.search(r"([0-9]+(?:\.[0-9]+)?)", lv)
    if m:
        return max(2.5, min(90.0, float(m.group(1)) * 3.2 + 1.0))
    # deterministic synthetic height: mostly 2-5 floors, but taller near centre
    return 6.0 + (h32("bh", bid) % 12) * 0.9


def is_landmark(tags):
    text = " ".join(str(tags.get(k, "")) for k in ("name", "name:en", "name:fa", "alt_name")).lower()
    for k in LANDMARK_KEYS:
        if k and k in text:
            return True
    return tags.get("historic") in {"monument", "memorial", "castle", "mosque", "palace"} and bool(tags.get("name"))


def building_type(tags):
    b = (tags.get("building") or "yes").lower()
    if b in {"mosque", "religious", "cathedral", "chapel"}:
        return "historic"
    if b in {"museum", "public", "civic", "government", "school", "university", "hospital"}:
        return "civic"
    if b in {"commercial", "retail", "shop", "supermarket", "mall", "hotel"}:
        return "commercial"
    if tags.get("tourism") in {"hotel", "hostel", "guest_house"}:
        return "commercial"
    if tags.get("tourism") == "museum":
        return "civic"
    if b in {"office"}:
        return "office"
    if b in {"industrial", "warehouse", "factory", "manufacture"}:
        return "industrial"
    if tags.get("historic") or tags.get("tourism") == "attraction":
        return "historic"
    if tags.get("shop") or tags.get("amenity") in {"restaurant", "bank", "cafe", "marketplace"}:
        return "commercial"
    if tags.get("office"):
        return "office"
    return "residential"


def fetch_osm():
    os.makedirs(CACHE, exist_ok=True)
    xs = []
    x = WEST
    while x < EAST - 1e-9:
        xs.append((x, min(x + TILE, EAST)))
        x += TILE
    ys = []
    y = SOUTH
    while y < NORTH - 1e-9:
        ys.append((y, min(y + TILE, NORTH)))
        y += TILE
    files = []
    for ix, (x0, x1) in enumerate(xs):
        for iy, (y0, y1) in enumerate(ys):
            path = os.path.join(CACHE, f"tile_{ix}_{iy}.xml")
            files.append(path)
            if os.path.exists(path) and os.path.getsize(path) > 1000:
                continue
            url = (f"https://api.openstreetmap.org/api/0.6/map?"
                   f"bbox={x0:.6f},{y0:.6f},{x1:.6f},{y1:.6f}")
            print("fetch", url, flush=True)
            req = urllib.request.Request(url, headers={
                "User-Agent": "IsfahanCityUtility/1.0 (educational prototype)",
                "Accept": "application/xml",
            })
            try:
                with urllib.request.urlopen(req, timeout=90) as r:
                    data = r.read()
                if len(data) < 500:
                    raise RuntimeError(f"short OSM response ({len(data)} bytes)")
                with open(path, "wb") as f:
                    f.write(data)
                time.sleep(0.4)
            except Exception as exc:
                print(f"  WARNING: OSM tile failed: {exc}", file=sys.stderr, flush=True)
    if not any(os.path.exists(p) and os.path.getsize(p) > 1000 for p in files):
        raise SystemExit("No OSM cache available. Check your connection or add osm_cache/*.xml.")
    return files


def parse_osm(files):
    nodes = {}
    ways = {}
    relations = {}
    for path in files:
        if not (os.path.exists(path) and os.path.getsize(path) > 500):
            continue
        try:
            root = ET.parse(path).getroot()
        except ET.ParseError as exc:
            print("  skip invalid XML", path, exc, file=sys.stderr)
            continue
        for n in root.findall("node"):
            try:
                nodes[n.attrib["id"]] = (float(n.attrib["lon"]), float(n.attrib["lat"]))
            except (KeyError, ValueError):
                pass
        for w in root.findall("way"):
            wid = w.attrib.get("id")
            if not wid:
                continue
            tags = {}
            for t in w.findall("tag"):
                tags[t.attrib.get("k", "")] = t.attrib.get("v", "")
            refs = [nd.attrib.get("ref") for nd in w.findall("nd")]
            ways[wid] = {"id": wid, "tags": tags, "refs": refs}
        for r in root.findall("relation"):
            rid = r.attrib.get("id")
            if not rid:
                continue
            tags = {}
            for t in r.findall("tag"):
                tags[t.attrib.get("k", "")] = t.attrib.get("v", "")
            members = [
                (m.attrib.get("type", ""), m.attrib.get("ref", ""), m.attrib.get("role", ""))
                for m in r.findall("member")
            ]
            relations[rid] = {"id": rid, "tags": tags, "members": members}
    return nodes, ways, relations


def extract_context(nodes, ways, relations):
    lon0 = (WEST + EAST) / 2
    lat0 = (SOUTH + NORTH) / 2
    buildings, roads, water_lines, water_polys, parks, trees, landmarks = [], [], [], [], [], [], []
    industrial_areas = []
    road_edges = []
    used_nodes = set()

    def coords_for(refs):
        out = []
        for r in refs:
            p = nodes.get(r)
            if p:
                out.append([round(p[0], 7), round(p[1], 7)])
        return out

    for wid, w in ways.items():
        tags = w["tags"]
        refs = w["refs"]
        coords = coords_for(refs)
        if len(coords) < 2:
            continue
        b = tags.get("building")
        highway = tags.get("highway")
        if b:
            ring = coords[:]
            if ring[0] != ring[-1]:
                ring.append(ring[0])
            area = ring_area(ring, lon0, lat0)
            if area < 18:
                continue
            lm = is_landmark(tags)
            name = tags.get("name") or tags.get("name:en") or ""
            h = parse_height(tags, wid)
            if lm:
                h = max(h, 14.0 + (h32("lm", wid) % 14))
            bid = f"B{wid}"
            btype = "historic" if lm else building_type(tags)
            rec = {
                "id": bid,
                "name": name,
                "source": "OSM",
                "type": btype,
                "height": round(h, 1),
                "levels": int(round((h - 1) / 3.2)) if h > 4 else 1,
                "landmark": bool(lm),
                "landmark_name": name if lm else "",
                "area": round(area, 1),
                "ring": ring,
                "cen": [round(ring_centroid(ring)[0], 7), round(ring_centroid(ring)[1], 7)],
            }
            buildings.append(rec)
            if lm:
                landmarks.append(rec["id"])
        if highway in ROAD_CLASSES:
            if len(coords) < 2:
                continue
            rid = f"R{wid}"
            road = {
                "id": rid,
                "class": highway,
                "name": tags.get("name") or tags.get("name:en") or "",
                "width": ROAD_WIDTH.get(highway, 7),
                "line": coords,
                "length": round(line_length(coords), 1),
            }
            roads.append(road)
            for i in range(len(refs) - 1):
                a, b2 = refs[i], refs[i + 1]
                if a in nodes and b2 in nodes:
                    road_edges.append({
                        "id": f"E{wid}_{i}",
                        "road": rid,
                        "class": highway,
                        "name": road["name"],
                        "a": a, "b": b2,
                        "line": [[round(nodes[a][0], 7), round(nodes[a][1], 7)],
                                 [round(nodes[b2][0], 7), round(nodes[b2][1], 7)]],
                        "length": round(line_length([nodes[a], nodes[b2]]), 1),
                    })
                    used_nodes.add(a); used_nodes.add(b2)
        if tags.get("landuse") == "industrial" and len(coords) >= 3:
            ring = coords[:]
            if ring[0] != ring[-1]:
                ring.append(ring[0])
            if ring_area(ring, lon0, lat0) > 500:
                industrial_areas.append({
                    "id": f"I{wid}",
                    "name": tags.get("name") or "",
                    "ring": ring,
                })
        ww = tags.get("waterway")
        if ww in {"river", "canal", "stream", "ditch"}:
            width = {"river": 55, "canal": 16, "stream": 6, "ditch": 4}.get(ww, 5)
            water_lines.append({
                "id": f"W{wid}", "class": ww, "name": tags.get("name") or "",
                "width": width, "line": coords,
            })
        if tags.get("natural") in {"water", "wetland"} or tags.get("water") or tags.get("landuse") == "reservoir":
            if len(coords) >= 3:
                ring = coords[:]
                if ring[0] != ring[-1]:
                    ring.append(ring[0])
                if ring_area(ring, lon0, lat0) > 80:
                    water_polys.append({"id": f"WP{wid}", "name": tags.get("name") or "", "ring": ring,
                                        "kind": tags.get("natural") or tags.get("water") or "water"})
        if tags.get("leisure") in {"park", "garden", "playground", "recreation_ground"} or \
                tags.get("landuse") in {"grass", "forest", "recreation_ground", "village_green"}:
            if len(coords) >= 3:
                ring = coords[:]
                if ring[0] != ring[-1]:
                    ring.append(ring[0])
                if ring_area(ring, lon0, lat0) > 60:
                    parks.append({"id": f"P{wid}", "name": tags.get("name") or "", "ring": ring,
                                  "kind": tags.get("leisure") or tags.get("landuse") or "park"})
        if tags.get("natural") == "tree" or tags.get("landuse") == "orchard":
            # nodes are handled below in the node loop; this catches tree rows as ways
            pass

    # Multipolygon buildings are common for mosques, bazaars, hotels and
    # museum/palace complexes.  They are represented as relations whose outer
    # member ways usually carry no building tag, so ways alone lose them.
    for rid, r in relations.items():
        tags = r.get("tags", {})
        if "building" not in tags:
            continue
        members = r.get("members", [])
        # Skip relations whose inner members are already independent buildings
        # (avoids a huge duplicate block around an existing footprint).
        has_inner_building = any(
            typ == "way" and role == "inner" and "building" in ways.get(ref, {}).get("tags", {})
            for typ, ref, role in members
        )
        if has_inner_building:
            continue
        outer_rings = []
        inner_rings = []
        for typ, ref, role in members:
            if typ != "way":
                continue
            w = ways.get(ref)
            if not w:
                continue
            coords = coords_for(w["refs"])
            if len(coords) < 3:
                continue
            ring = coords[:]
            if ring[0] != ring[-1]:
                ring.append(ring[0])
            if role == "outer":
                outer_rings.append(ring)
            elif role == "inner" and ring_area(ring, lon0, lat0) >= 8:
                inner_rings.append(ring)
        if not outer_rings:
            continue
        lm = is_landmark(tags)
        name = tags.get("name") or tags.get("name:en") or ""
        h = parse_height(tags, rid)
        if lm:
            h = max(h, 14.0 + (h32("lm", rid) % 14))
        btype = "historic" if lm else building_type(tags)
        for k, ring in enumerate(outer_rings):
            area = ring_area(ring, lon0, lat0)
            if area < 18:
                continue
            holes = []
            for hr in inner_rings:
                hx, hy = ring_centroid(hr)
                hx, hy = local_xy(hx, hy, lon0, lat0)
                if point_in_ring(hx, hy, ring, lon0, lat0):
                    holes.append(hr)
            bid = f"BR{rid}" if k == 0 else f"BR{rid}_{k + 1}"
            cx, cy = ring_centroid(ring)
            rec = {
                "id": bid,
                "name": name,
                "source": "OSM",
                "type": btype,
                "height": round(h, 1),
                "levels": int(round((h - 1) / 3.2)) if h > 4 else 1,
                "landmark": bool(lm),
                "landmark_name": name if lm else "",
                "area": round(area, 1),
                "ring": ring,
                "holes": holes,
                "cen": [round(cx, 7), round(cy, 7)],
            }
            buildings.append(rec)
            if lm:
                landmarks.append(rec["id"])

    for nid, (lon, lat) in nodes.items():
        # We only know coordinates here; tags for tree nodes are not in `nodes`.
        pass

    # trees are collected in a second XML pass below
    return {
        "buildings": buildings, "roads": roads, "road_edges": road_edges,
        "water_lines": water_lines, "water_polys": water_polys,
        "parks": parks, "trees": trees, "landmarks": landmarks,
        "industrial_areas": industrial_areas,
    }


def extract_trees(files):
    trees = []
    for path in files:
        if not (os.path.exists(path) and os.path.getsize(path) > 500):
            continue
        try:
            root = ET.parse(path).getroot()
        except ET.ParseError:
            continue
        for n in root.findall("node"):
            tags = {t.attrib.get("k", ""): t.attrib.get("v", "") for t in n.findall("tag")}
            if tags.get("natural") == "tree":
                if (h32("tree", n.attrib.get("id")) % 3) == 0:
                    trees.append([round(float(n.attrib["lon"]), 7), round(float(n.attrib["lat"]), 7)])
    return trees[:700]


def offset_line(line, offset_m, lon0, lat0):
    if len(line) < 2:
        return line
    out = []
    for i, p in enumerate(line):
        if i == 0:
            a, b = line[0], line[1]
        elif i == len(line) - 1:
            a, b = line[-2], line[-1]
        else:
            a, b = line[i - 1], line[i + 1]
        ax, ay = local_xy(a[0], a[1], lon0, lat0)
        bx, by = local_xy(b[0], b[1], lon0, lat0)
        dx, dy = bx - ax, by - ay
        L = math.hypot(dx, dy) or 1.0
        nx, ny = -dy / L, dx / L
        x, y = local_xy(p[0], p[1], lon0, lat0)
        x += nx * offset_m
        y += ny * offset_m
        q = from_local_xy(x, y, lon0, lat0)
        out.append([round(q[0], 7), round(q[1], 7)])
    return out


def point_in_ring(x, y, ring, lon0, lat0):
    pts = [local_xy(p[0], p[1], lon0, lat0) for p in ring]
    inside = False
    j = len(pts) - 1
    for i in range(len(pts)):
        xi, yi = pts[i]
        xj, yj = pts[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / ((yj - yi) or 1e-12) + xi:
            inside = not inside
        j = i
    return inside


def point_in_boundary(lon, lat):
    """Ray-casting point-in-polygon test against the supplied site boundary."""
    inside = False
    ring = BOUNDARY
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / ((yj - yi) or 1e-12) + xi:
            inside = not inside
        j = i
    return inside


def _ring_orientation(ring):
    s = 0.0
    for a, b in zip(ring, ring[1:]):
        s += a[0] * b[1] - b[0] * a[1]
    return 1.0 if s >= 0 else -1.0


def _edge_inside(p, a, b, orient):
    cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
    return cross * orient >= -1e-12


def _seg_intersection_t(a, b, c, d):
    rx, ry = b[0] - a[0], b[1] - a[1]
    sx, sy = d[0] - c[0], d[1] - c[1]
    den = rx * sy - ry * sx
    if abs(den) < 1e-15:
        return None
    qx, qy = c[0] - a[0], c[1] - a[1]
    t = (qx * sy - qy * sx) / den
    u = (qx * ry - qy * rx) / den
    if -1e-9 <= t <= 1 + 1e-9 and -1e-9 <= u <= 1 + 1e-9:
        return max(0.0, min(1.0, t))
    return None


def clip_polygon(ring, clip=None):
    """Sutherland-Hodgman clip of a polygon ring to the convex site boundary."""
    clip = clip or BOUNDARY
    if len(ring) < 3:
        return []
    pts = ring[:-1] if ring[0] == ring[-1] else ring
    if len(pts) < 3:
        return []
    orient = _ring_orientation(clip)
    out = pts[:]
    for i in range(len(clip)):
        a = clip[i]
        b = clip[(i + 1) % len(clip)]
        if not out:
            break
        inp, out = out, []
        s = inp[-1]
        s_in = _edge_inside(s, a, b, orient)
        for e in inp:
            e_in = _edge_inside(e, a, b, orient)
            if e_in:
                if not s_in:
                    t = _seg_intersection_t(s, e, a, b)
                    if t is not None:
                        out.append([s[0] + (e[0] - s[0]) * t, s[1] + (e[1] - s[1]) * t])
                out.append(e)
            elif s_in:
                t = _seg_intersection_t(s, e, a, b)
                if t is not None:
                    out.append([s[0] + (e[0] - s[0]) * t, s[1] + (e[1] - s[1]) * t])
            s, s_in = e, e_in
    if len(out) < 3:
        return []
    out.append(out[0])
    return [[round(p[0], 7), round(p[1], 7)] for p in out]


def clip_line(line, clip=None):
    """Clip a polyline to the convex site boundary, returning one or more parts."""
    clip = clip or BOUNDARY
    if len(line) < 2:
        return []
    parts, cur = [], []
    for a, b in zip(line, line[1:]):
        ts = [0.0, 1.0]
        for i in range(len(clip)):
            t = _seg_intersection_t(a, b, clip[i], clip[(i + 1) % len(clip)])
            if t is not None:
                ts.append(t)
        ts = sorted(set(round(t, 10) for t in ts))
        for t0, t1 in zip(ts, ts[1:]):
            if t1 - t0 < 1e-10:
                continue
            p0 = [a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0]
            p1 = [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1]
            mid = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2]
            if point_in_boundary(mid[0], mid[1]):
                if not cur or math.hypot(cur[-1][0] - p0[0], cur[-1][1] - p0[1]) > 1e-9:
                    if cur:
                        parts.append(cur)
                    cur = [p0]
                cur.append(p1)
            elif cur:
                parts.append(cur)
                cur = []
    if cur:
        parts.append(cur)
    out = []
    for part in parts:
        clean = [part[0]]
        for p in part[1:]:
            if math.hypot(p[0] - clean[-1][0], p[1] - clean[-1][1]) > 1e-9:
                clean.append(p)
        if len(clean) >= 2 and line_length(clean) > 0.4:
            out.append(clean)
    return out


def clip_context(ctx, nodes):
    """Clip all OSM context to the supplied boundary before generation."""
    lon0 = (WEST + EAST) / 2
    lat0 = (SOUTH + NORTH) / 2
    buildings = []
    for b in ctx.get("buildings", []):
        ring = clip_polygon(b.get("ring", []))
        if len(ring) < 4:
            continue
        area = ring_area(ring, lon0, lat0)
        if area < 18:
            continue
        rec = dict(b)
        rec["ring"] = ring
        rec["area"] = round(area, 1)
        cx, cy = ring_centroid(ring)
        rec["cen"] = [round(cx, 7), round(cy, 7)]
        rec.pop("holes", None)
        buildings.append(rec)
    ctx["buildings"] = buildings

    roads = []
    for r in ctx.get("roads", []):
        for k, part in enumerate(clip_line(r.get("line", []))):
            rec = dict(r)
            rec["line"] = part
            rec["length"] = round(line_length(part), 1)
            if k:
                rec["id"] = f"{r['id']}_{k + 1}"
            roads.append(rec)
    ctx["roads"] = roads

    road_edges = []
    for e in ctx.get("road_edges", []):
        a, b = nodes.get(e.get("a")), nodes.get(e.get("b"))
        if not a or not b:
            continue
        if not point_in_boundary(a[0], a[1]) or not point_in_boundary(b[0], b[1]):
            continue
        if not point_in_boundary(e["line"][0][0], e["line"][0][1]) or \
                not point_in_boundary(e["line"][1][0], e["line"][1][1]):
            continue
        road_edges.append(e)
    ctx["road_edges"] = road_edges

    water_lines = []
    for w in ctx.get("water_lines", []):
        for k, part in enumerate(clip_line(w.get("line", []))):
            rec = dict(w)
            rec["line"] = part
            if k:
                rec["id"] = f"{w['id']}_{k + 1}"
            water_lines.append(rec)
    ctx["water_lines"] = water_lines

    for key, min_area in (("water_polys", 80), ("parks", 60), ("industrial_areas", 500)):
        kept = []
        for p in ctx.get(key, []):
            ring = clip_polygon(p.get("ring", []))
            if len(ring) < 4:
                continue
            if ring_area(ring, lon0, lat0) < min_area:
                continue
            rec = dict(p)
            rec["ring"] = ring
            kept.append(rec)
        ctx[key] = kept

    ctx["trees"] = [p for p in ctx.get("trees", []) if point_in_boundary(p[0], p[1])]
    keep_landmarks = {b["id"] for b in ctx["buildings"]}
    ctx["landmarks"] = [i for i in ctx.get("landmarks", []) if i in keep_landmarks]
    return ctx


def generate_city_buildings(ctx):
    """Densify the sparse OSM building coverage with a deterministic urban fabric.

    The real OSM footprints and landmarks are kept.  Synthetic street-front
    buildings are generated along the real road network, so the 3D scene follows
    the actual Isfahan street pattern without pretending to be surveyed data.
    """
    lon0 = (WEST + EAST) / 2
    lat0 = (SOUTH + NORTH) / 2
    cell = 5.0
    occ = set()
    existing = ctx["buildings"]
    roads = ctx["roads"]
    water_polys = ctx["water_polys"]
    parks = ctx["parks"]

    def cells_for(x, y, r=1):
        ix, iy = int(math.floor(x / cell)), int(math.floor(y / cell))
        for dx in range(-r, r + 1):
            for dy in range(-r, r + 1):
                yield ix + dx, iy + dy

    def blocked(x, y, r=1):
        return any((ix, iy) in occ for ix, iy in cells_for(x, y, r))

    def mark(x, y, r=1):
        for k in cells_for(x, y, r):
            occ.add(k)

    def inside_context(x, y):
        for p in parks:
            if point_in_ring(x, y, p["ring"], lon0, lat0):
                return True
        for p in water_polys:
            if point_in_ring(x, y, p["ring"], lon0, lat0):
                return True
        for w in ctx["water_lines"]:
            # width is in metres; check distance to river/canal centreline
            if len(w["line"]) < 2:
                continue
            half = w["width"] / 2.0 + 4
            for a, b in zip(w["line"], w["line"][1:]):
                ax, ay = local_xy(a[0], a[1], lon0, lat0)
                bx, by = local_xy(b[0], b[1], lon0, lat0)
                dx, dy = bx - ax, by - ay
                L2 = dx * dx + dy * dy or 1
                t = max(0.0, min(1.0, ((x - ax) * dx + (y - ay) * dy) / L2))
                if math.hypot(x - (ax + t * dx), y - (ay + t * dy)) < half:
                    return True
        return False

    # reserve road corridors and existing building footprints
    for r in roads:
        pts = [local_xy(p[0], p[1], lon0, lat0) for p in r["line"]]
        for a, b in zip(pts, pts[1:]):
            ax, ay = a
            bx, by = b
            L = math.hypot(bx - ax, by - ay)
            steps = max(1, int(L / 3.0))
            for i in range(steps + 1):
                x = ax + (bx - ax) * i / steps
                y = ay + (by - ay) * i / steps
                mark(x, y, 1)
    for b in existing:
        pts = [local_xy(p[0], p[1], lon0, lat0) for p in b["ring"]]
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        for ix in range(int(min(xs) / cell) - 1, int(max(xs) / cell) + 2):
            for iy in range(int(min(ys) / cell) - 1, int(max(ys) / cell) + 2):
                occ.add((ix, iy))

    priority = {"motorway": 0, "trunk": 1, "primary": 2, "secondary": 3,
                "tertiary": 4, "unclassified": 5, "residential": 6,
                "living_street": 7, "pedestrian": 8, "service": 9}
    roads = sorted(roads, key=lambda r: (priority.get(r["class"], 9), -r["length"]))
    new = []
    max_new = 2350
    for road in roads:
        if len(new) >= max_new:
            break
        pts = [local_xy(p[0], p[1], lon0, lat0) for p in road["line"]]
        if len(pts) < 2:
            continue
        step = 16.0
        # walk the road polyline and place buildings on both sides
        for a, b in zip(pts, pts[1:]):
            ax, ay = a
            bx, by = b
            seglen = math.hypot(bx - ax, by - ay)
            if seglen < 2:
                continue
            n = max(1, int(seglen / step))
            for i in range(n + 1):
                if len(new) >= max_new:
                    break
                t = i / n
                x = ax + (bx - ax) * t
                y = ay + (by - ay) * t
                tx, ty = (bx - ax) / seglen, (by - ay) / seglen
                nx, ny = -ty, tx
                for side in (-1, 1):
                    if (h32("side", road["id"], i, side) % 100) > 84:
                        continue
                    off = road["width"] / 2.0 + 7.0 + (h32("off", road["id"], i, side) % 7)
                    cx = x + nx * off * side
                    cy = y + ny * off * side
                    if blocked(cx, cy, 1) or inside_context(cx, cy):
                        continue
                    w = 9.0 + (h32("w", road["id"], i, side) % 13)
                    d = 8.0 + (h32("d", road["id"], i, side) % 9)
                    # footprint corners in local coordinates, rotated to the street
                    corners = []
                    for sx, sy in ((-w / 2, -d / 2), (w / 2, -d / 2), (w / 2, d / 2), (-w / 2, d / 2)):
                        px = cx + tx * sx + nx * sy
                        py = cy + ty * sx + ny * sy
                        q = from_local_xy(px, py, lon0, lat0)
                        corners.append([round(q[0], 7), round(q[1], 7)])
                    corners.append(corners[0])
                    area = w * d
                    if area < 60:
                        continue
                    cls = road["class"]
                    commercial = cls in {"motorway", "trunk", "primary", "secondary"} and (h32("c", road["id"], i, side) % 100) < 55
                    # taller near the Chaharbagh / Naqsh-e Jahan core
                    dc = math.hypot(cx, cy)
                    h = 7.0 + (h32("h", road["id"], i, side) % 5) * 3.1
                    if commercial:
                        h += 3.5
                    if dc < 450:
                        h += 2.0 + (h32("hc", road["id"], i, side) % 4) * 1.8
                    h = min(34.0, h)
                    b = {
                        "id": f"BD{len(new)+1:04d}",
                        "name": "",
                        "source": "SITE",
                        "type": "commercial" if commercial else "residential",
                        "height": round(h, 1),
                        "levels": int(round((h - 1) / 3.2)),
                        "landmark": False,
                        "landmark_name": "",
                        "area": round(area, 1),
                        "ring": corners,
                        "cen": [round((corners[0][0] + corners[2][0]) / 2, 7),
                                round((corners[0][1] + corners[2][1]) / 2, 7)],
                        "services": {},
                    }
                    new.append(b)
                    mark(cx, cy, 1)
    ctx["buildings"].extend(new)

    # A light tree layer around the real streets.
    if len(ctx["trees"]) < 260:
        for road in roads[:140]:
            pts = [local_xy(p[0], p[1], lon0, lat0) for p in road["line"]]
            for a, b in zip(pts, pts[1:]):
                ax, ay = a
                bx, by = b
                L = math.hypot(bx - ax, by - ay)
                if L < 20:
                    continue
                n = max(1, int(L / 55))
                for i in range(n):
                    t = (i + 0.5) / n
                    x = ax + (bx - ax) * t
                    y = ay + (by - ay) * t
                    tx, ty = (bx - ax) / L, (by - ay) / L
                    for side in (-1, 1):
                        if len(ctx["trees"]) >= 650:
                            break
                        off = road["width"] / 2.0 + 3.0
                        q = from_local_xy(x - ty * off * side, y + tx * off * side, lon0, lat0)
                        ctx["trees"].append([round(q[0], 7), round(q[1], 7)])
    return len(new)


def generate_site_buildings(ctx):
    """Add a restrained research/technology-park fabric inside the boundary.

    Real OSM footprints (university, technology towers, mosque and service
    buildings) are kept.  Empty parcels receive deterministic local research,
    office, workshop and utility buildings placed along the real street network.
    Nothing is generated outside the supplied polygon.
    """
    lon0 = (WEST + EAST) / 2
    lat0 = (SOUTH + NORTH) / 2
    cell = 7.0
    occ = set()
    out = []
    parks = ctx.get("parks", [])
    water_polys = ctx.get("water_polys", [])
    water_lines = ctx.get("water_lines", [])
    roads = ctx.get("roads", [])

    def cells_for(x, y, r=1):
        ix, iy = int(math.floor(x / cell)), int(math.floor(y / cell))
        for dx in range(-r, r + 1):
            for dy in range(-r, r + 1):
                yield ix + dx, iy + dy

    def blocked(x, y, r=1):
        return any(k in occ for k in cells_for(x, y, r))

    def mark(x, y, r=1):
        for k in cells_for(x, y, r):
            occ.add(k)

    def inside_site(x, y):
        lon, lat = from_local_xy(x, y, lon0, lat0)
        return point_in_boundary(lon, lat)

    def in_protected(x, y):
        for p in parks:
            if point_in_ring(x, y, p["ring"], lon0, lat0):
                return True
        for p in water_polys:
            if point_in_ring(x, y, p["ring"], lon0, lat0):
                return True
        for w in water_lines:
            line = w.get("line", [])
            for a, b in zip(line, line[1:]):
                ax, ay = local_xy(a[0], a[1], lon0, lat0)
                bx, by = local_xy(b[0], b[1], lon0, lat0)
                dx, dy = bx - ax, by - ay
                L2 = dx * dx + dy * dy or 1.0
                t = max(0.0, min(1.0, ((x - ax) * dx + (y - ay) * dy) / L2))
                if math.hypot(x - (ax + t * dx), y - (ay + t * dy)) < 9:
                    return True
        return False

    def add_building(cx, cy, w, d, ang, btype, h, name, source="SITE", landmark=False):
        ca, sa = math.cos(ang), math.sin(ang)
        pts = []
        for dx, dy in ((-w / 2, -d / 2), (w / 2, -d / 2), (w / 2, d / 2), (-w / 2, d / 2)):
            x = cx + dx * ca - dy * sa
            y = cy + dx * sa + dy * ca
            lon, lat = from_local_xy(x, y, lon0, lat0)
            if not point_in_boundary(lon, lat):
                return None
            pts.append([round(lon, 7), round(lat, 7)])
        pts.append(pts[0])
        area = w * d
        if area < 130:
            return None
        if blocked(cx, cy, 2) or in_protected(cx, cy):
            return None
        if not inside_site(cx, cy):
            return None
        bid = f"I{h32('site-bld', round(cx, 1), round(cy, 1)) % 900000 + 100000}"
        rec = {
            "id": bid,
            "name": name,
            "source": source,
            "type": btype,
            "height": round(h, 1),
            "levels": max(1, int(round((h - 1) / 3.2))),
            "landmark": bool(landmark),
            "landmark_name": name if landmark else "",
            "area": round(area, 1),
            "ring": pts,
            "cen": [round(from_local_xy(cx, cy, lon0, lat0)[0], 7),
                    round(from_local_xy(cx, cy, lon0, lat0)[1], 7)],
        }
        mark(cx, cy, 3)
        out.append(rec)
        return rec

    # Reserve existing OSM footprints and road corridors.
    for b in ctx.get("buildings", []):
        for p in b.get("ring", []):
            x, y = local_xy(p[0], p[1], lon0, lat0)
            mark(x, y, 1)
        c = b.get("cen")
        if c:
            x, y = local_xy(c[0], c[1], lon0, lat0)
            mark(x, y, 3)
        out.append(b)
    for road in roads:
        line = road.get("line", [])
        for a, b in zip(line, line[1:]):
            ax, ay = local_xy(a[0], a[1], lon0, lat0)
            bx, by = local_xy(b[0], b[1], lon0, lat0)
            L = math.hypot(bx - ax, by - ay)
            steps = max(1, int(L / 4.0))
            for i in range(steps + 1):
                t = i / steps
                mark(ax + (bx - ax) * t, ay + (by - ay) * t, 1)

    # 1) Research / office / workshop frontage along the real roads.
    for road in sorted(roads, key=lambda r: -r["length"])[:150]:
        line = road["line"]
        if len(line) < 2:
            continue
        for i in range(len(line) - 1):
            ax, ay = local_xy(line[i][0], line[i][1], lon0, lat0)
            bx, by = local_xy(line[i + 1][0], line[i + 1][1], lon0, lat0)
            seg = math.hypot(bx - ax, by - ay)
            if seg < 8:
                continue
            steps = max(1, int(seg // 105))
            for k in range(steps):
                t = (k + 0.5) / steps
                x, y = ax + (bx - ax) * t, ay + (by - ay) * t
                ang = math.atan2(by - ay, bx - ax)
                h = hh("site-road", road["id"], i, k)
                for side in (-1, 1):
                    if hh("site-side", road["id"], i, k, side) < 0.42:
                        continue
                    off = 24 + 26 * hh("site-off", road["id"], i, k, side)
                    nx, ny = -math.sin(ang) * side, math.cos(ang) * side
                    w = 24 + 30 * hh("site-w", road["id"], i, k, side)
                    d = 18 + 20 * hh("site-d", road["id"], i, k, side)
                    if h < 0.38:
                        typ, nm = "office", "ساختمان فناوری"
                        hhgt = 16 + 14 * hh("site-oh", road["id"], i, k, side)
                    elif h < 0.68:
                        typ, nm = "commercial", "مرکز خدمات فناوری"
                        hhgt = 10 + 10 * hh("site-ch", road["id"], i, k, side)
                    elif h < 0.88:
                        typ, nm = "industrial", "کارگاه نمونه‌سازی"
                        hhgt = 8 + 8 * hh("site-ih", road["id"], i, k, side)
                    else:
                        typ, nm = "warehouse", "انبار تجهیزات"
                        hhgt = 7 + 6 * hh("site-wh", road["id"], i, k, side)
                    nm += " " + str(100 + h32("site-nm", road["id"], i, k, side) % 800)
                    add_building(x + nx * off, y + ny * off, w, d, ang, typ, hhgt, nm)

    # 2) Sparse parcel fill for coverage away from the main frontage.
    gx = DIST_BBOX[0] + 0.0005
    while gx < DIST_BBOX[2] - 0.0004:
        gy = DIST_BBOX[1] + 0.0005
        while gy < DIST_BBOX[3] - 0.0004:
            x, y = local_xy(gx, gy, lon0, lat0)
            jx = x + (hh("site-gx", round(gx, 5), round(gy, 5)) - 0.5) * 34
            jy = y + (hh("site-gy", round(gx, 5), round(gy, 5)) - 0.5) * 30
            if inside_site(jx, jy) and not blocked(jx, jy, 3) and not in_protected(jx, jy):
                h = hh("site-grid", round(gx, 5), round(gy, 5))
                if h < 0.50:
                    typ, nm = "office", "ساختمان اداری پژوهش"
                    hhgt = 12 + 16 * hh("site-gh", round(gx, 5), round(gy, 5))
                elif h < 0.78:
                    typ, nm = "industrial", "کارگاه پژوهش و ساخت"
                    hhgt = 8 + 9 * hh("site-gih", round(gx, 5), round(gy, 5))
                else:
                    typ, nm = "warehouse", "انبار پشتیبانی"
                    hhgt = 7 + 6 * hh("site-gwh", round(gx, 5), round(gy, 5))
                nm += " " + str(h32("site-gn", round(gx, 5), round(gy, 5)) % 900 + 100)
                add_building(jx, jy, 30 + 22 * hh("site-gw", round(gx, 5), round(gy, 5)),
                             22 + 16 * hh("site-gd", round(gx, 5), round(gy, 5)),
                             (hh("site-ga", round(gx, 5), round(gy, 5)) - 0.5) * 0.5, typ, hhgt, nm)
            gy += 0.00105
        gx += 0.00125

    # 3) A few clearly named local anchors for orientation.
    cx, cy = local_xy(DIST_CENTER[0], DIST_CENTER[1], lon0, lat0)
    anchors = [
        ("مرکز نوآوری شهرک علمی تحقیقاتی", "office", 34, -190, -80, 58, 40),
        ("مرکز خدمات فناوری اصفهان", "civic", 24, 250, -20, 62, 42),
        ("برج پژوهش و فناوری", "office", 42, 70, 180, 46, 38),
        ("کارگاه نمونه‌سازی و ساخت", "industrial", 16, -300, 150, 66, 40),
        ("مرکز پایش زیرساخت", "utility", 20, 330, 210, 44, 32),
    ]
    for name, typ, h, dx, dy, w, d in anchors:
        add_building(cx + dx, cy + dy, w, d, 0.18, typ, h, name, landmark=True)

    return out


def connected_components(edges):
    adj = defaultdict(list)
    for e in edges:
        adj[e["a"]].append(e["b"])
        adj[e["b"]].append(e["a"])
    seen = set()
    comps = []
    for n in list(adj):
        if n in seen:
            continue
        q = [n]
        seen.add(n)
        comp = []
        while q:
            x = q.pop()
            comp.append(x)
            for y in adj[x]:
                if y not in seen:
                    seen.add(y)
                    q.append(y)
        comps.append(comp)
    return comps


def largest_component(edges):
    if not edges:
        return []
    comps = connected_components(edges)
    if len(comps) <= 1:
        return edges
    # keep largest component's node ids
    big = max(comps, key=len)
    keep = set(big)
    return [e for e in edges if e["a"] in keep and e["b"] in keep]


def _seg_intersection(a, b, c, d):
    """Return (x, y) where 2D segments cross, or None."""
    ax, ay = a
    bx, by = b
    cx, cy = c
    dx, dy = d
    r_x, r_y = bx - ax, by - ay
    s_x, s_y = dx - cx, dy - cy
    den = r_x * s_y - r_y * s_x
    if abs(den) < 1e-12:
        return None
    t = ((cx - ax) * s_y - (cy - ay) * s_x) / den
    u = ((cx - ax) * r_y - (cy - ay) * r_x) / den
    if -1e-9 <= t <= 1 + 1e-9 and -1e-9 <= u <= 1 + 1e-9:
        return (ax + t * r_x, ay + t * r_y)
    return None


def _seg_distance(a, b, c, d):
    def pd(p, q, r):
        qx, qy = q
        px, py = p
        rx, ry = r
        vx, vy = rx - qx, ry - qy
        L2 = vx * vx + vy * vy
        if L2 <= 1e-12:
            return math.hypot(px - qx, py - qy)
        t = max(0.0, min(1.0, ((px - qx) * vx + (py - qy) * vy) / L2))
        return math.hypot(px - (qx + t * vx), py - (qy + t * vy))
    return min(pd(a, c, d), pd(b, c, d), pd(c, a, b), pd(d, a, b))


def generate_telecom(ctx, nodes):
    """Generate a site-specific telecom network on the OSM road graph.

    The network is deliberately meshed: FDH -> FDTs, an FDT ring, and each FAT
    fed from two FDTs.  Every cable has a real channel route, so the runtime's
    cut analysis can isolate nodes, find alternative cable paths and report
    pass-through buildings exactly like the original runtime behaviour.
    """
    lon0 = (WEST + EAST) / 2
    lat0 = (SOUTH + NORTH) / 2
    layouts = {
        "E": {"rows": [[6, 6], [3, 3, 3]], "px": [200, 150], "py": [200], "ducts": 5, "name": "E"},
        "H": {"rows": [[6, 6], [3, 3]], "px": [200, 200], "py": [200], "ducts": 4, "name": "H"},
        "F": {"rows": [[6, 6], [3, 3, 3, 3]], "px": [200, 150], "py": [200], "ducts": 6, "name": "F"},
        "T": {"rows": [[4, 4, 4, 4, 4], [4, 4, 4, 4, 4]], "px": [200, 200], "py": [200], "ducts": 10, "name": "T"},
    }
    layout_ducts = {k: v["ducts"] for k, v in layouts.items()}

    def sub_array(n, v=4):
        out = [0] * 20
        for i in range(min(n, 20)):
            out[i] = v
        return out

    def make_manhole(nid, lon, lat, idx):
        e, n = fwd_utm(lon, lat)
        x, y = local_xy(lon, lat, lon0, lat0)
        nd = 4 + h32("ducts", nid) % 4
        lay = "E" if nd == 5 else ("F" if nd == 6 else "H")
        name = f"IFC-MH-{idx:04d}"
        props = {
            "asset_id": nid, "name": name, "kind": "manhole", "type_code": "118",
            "n_ducts": nd,
            "faces": {
                "A": {"ducts": nd, "layout": lay, "sub": sub_array(nd, 4)},
                "C": {"ducts": max(2, nd - 1), "layout": lay, "sub": sub_array(max(2, nd - 1), 4)},
            },
            "size": "80*80*100", "cover": "فلزی", "equip_code": None, "place_code": None,
            "local_x": round(x, 2), "local_y": round(y, 2),
            "utm_e": round(e, 3), "utm_n": round(n, 3),
            "z_ground": None, "depth": round(0.78 + 0.34 * hh("mhd", nid), 2),
            "district": NAME_FA,
        }
        return {"type": "Feature", "id": nid, "properties": props,
                "geometry": {"type": "Point", "coordinates": [round(lon, 7), round(lat, 7)]}}

    # 1) Manholes on every node of the clipped OSM road graph.
    edges = []
    seen = set()
    for e in sorted(ctx.get("road_edges", []), key=lambda z: -z.get("length", 0)):
        if not e.get("line") or len(e["line"]) < 2:
            continue
        if e.get("a") not in nodes or e.get("b") not in nodes:
            continue
        if e.get("length", 0) < 4:
            continue
        k = (min(e["a"], e["b"]), max(e["a"], e["b"]),
             e["line"][0][0], e["line"][0][1], e["line"][-1][0], e["line"][-1][1])
        if k in seen:
            continue
        seen.add(k)
        edges.append(e)
    # Keep the network responsive and focused.
    node_set = set()
    selected_edges = []
    for e in edges:
        pair = {e["a"], e["b"]}
        if len(node_set | pair) <= 620 or pair <= node_set:
            selected_edges.append(e)
            node_set |= pair
    edges = selected_edges

    mh_features, mh_meta, mh_by_osm = [], {}, {}
    for e in edges:
        for nid in (e["a"], e["b"]):
            if nid in mh_by_osm:
                continue
            lon, lat = nodes[nid]
            if not point_in_boundary(lon, lat):
                continue
            idx = len(mh_features) + 1
            mhid = f"MH:ifc-{idx:04d}"
            mh = make_manhole(mhid, lon, lat, idx)
            mh_features.append(mh)
            x, y = local_xy(lon, lat, lon0, lat0)
            meta = {"id": mhid, "name": mh["properties"]["name"], "lon": lon, "lat": lat, "x": x, "y": y}
            mh_meta[mhid] = meta
            mh_by_osm[nid] = mhid

    channel_features = []
    adj = defaultdict(list)
    node_name = {v["id"]: v["name"] for v in mh_meta.values()}

    def add_channel(oid, did, line, okind="manhole", dkind="manhole",
                    prefix="CH", nd=4, layout="E", ctype="بتنی"):
        chid = f"CH:ifc-{len(channel_features) + 1:04d}"
        if oid == did or len(line) < 2:
            return None
        length = line_length(line)
        if length < 0.4:
            return None
        depth = round(0.72 + 0.38 * hh("chd", chid), 2)
        props = {
            "asset_id": chid,
            "name": f"{prefix}-{len(channel_features) + 1:04d}",
            "kind": "duct",
            "channel_type": ctype,
            "n_ducts": nd,
            "sub_per_duct": 1,
            "layout": layout,
            "duct_material": "PVC",
            "duct_size": "110",
            "depth_min_mm": int(depth * 1000 - 25),
            "depth_max_mm": int(depth * 1000 + 25),
            "depth_quality": "SITE",
            "depth_raw": f"{depth:.2f} m",
            "origin_id": oid, "dest_id": did,
            "origin": node_name.get(oid, oid), "dest": node_name.get(did, did),
            "origin_kind": okind, "dest_kind": dkind,
            "origin_face": "A", "dest_face": "C",
            "has_geometry": True,
            "length_m_straight": round(length, 1),
            "district": NAME_FA,
        }
        f = {"type": "Feature", "id": chid, "properties": props,
             "geometry": {"type": "LineString", "coordinates": [[round(p[0], 7), round(p[1], 7)] for p in line]}}
        channel_features.append(f)
        adj[oid].append((did, chid, length))
        adj[did].append((oid, chid, length))
        return f

    for e in edges:
        oid, did = mh_by_osm.get(e["a"]), mh_by_osm.get(e["b"])
        if not oid or not did:
            continue
        nd = 3 + h32("chduct", e["id"]) % 4
        lay = "E" if nd == 5 else ("F" if nd == 6 else "H")
        ctype = "بتنی" if e.get("class") not in {"service", "residential", "living_street"} else "زیرزمینی"
        add_channel(oid, did, e["line"], nd=nd, layout=lay, ctype=ctype)

    # 2) Terminals in the largest building per 165 m cell, distributed across
    #    the whole site.  Each terminal sits on its building centroid so the
    #    runtime's 40 m terminal/building binding is deterministic.
    cell = 165.0
    buckets = {}
    for b in ctx.get("buildings", []):
        if b.get("area", 0) < 70:
            continue
        c = b.get("cen")
        if not c or not point_in_boundary(c[0], c[1]):
            continue
        x, y = local_xy(c[0], c[1], lon0, lat0)
        k = (int(math.floor(x / cell)), int(math.floor(y / cell)))
        old = buckets.get(k)
        score = (1 if b.get("landmark") else 0, b.get("area", 0))
        if old is None or score > old[0]:
            buckets[k] = (score, b, x, y)
    selected = [(v[1], v[2], v[3]) for v in buckets.values()]
    selected.sort(key=lambda t: -t[0].get("area", 0))
    selected = selected[:40]
    if not selected:
        # Tiny fallback: put one terminal near the site centre.
        x, y = local_xy(DIST_CENTER[0], DIST_CENTER[1], lon0, lat0)
        selected = [({"id": "fallback", "name": NAME_FA, "cen": DIST_CENTER, "area": 100}, x, y)]

    cx, cy = local_xy(DIST_CENTER[0], DIST_CENTER[1], lon0, lat0)
    fdh_item = min(selected, key=lambda t: math.hypot(t[1] - cx, t[2] - cy))
    others = [t for t in selected if t is not fdh_item]
    others.sort(key=lambda t: math.atan2(t[2] - cy, t[1] - cx))
    fdts, fdt_ids = [], set()
    if others:
        for j in range(min(4, len(others))):
            idx = int((j + 0.5) * len(others) / min(4, len(others)))
            idx = min(idx, len(others) - 1)
            while idx in fdt_ids and idx + 1 < len(others):
                idx += 1
            if idx not in fdt_ids:
                fdts.append(others[idx])
                fdt_ids.add(idx)

    terminals, term_records = [], []
    fat_i = 0
    for j, (b, x, y) in enumerate(selected):
        if b is fdh_item[0]:
            cls = "FDH"
        elif any(b is q[0] for q in fdts):
            cls = "FDT"
        else:
            cls = "FAT"
            fat_i += 1
        idx = len(terminals) + 1
        tid = f"TM:ifc-{idx:04d}"
        if cls == "FDH":
            name = "IFC-FDH-01"
        elif cls == "FDT":
            name = f"IFC-FDT-{len([t for t in terminals if t['properties']['terminal_class'] == 'FDT']) + 1:02d}"
        else:
            name = f"IFC-FAT-{fat_i:02d}"
        lon, lat = b["cen"]
        e, n = fwd_utm(lon, lat)
        nd = 4 if cls == "FAT" else 6
        lay = "E" if nd == 5 else ("F" if nd == 6 else "H")
        props = {
            "asset_id": tid, "name": name, "kind": "terminal",
            "terminal_class": cls,
            "layout": lay, "n_ducts": nd, "sub": sub_array(nd, 4),
            "standard_name": name, "legacy_name": name,
            "location_desc": b.get("name") or NAME_FA,
            "utm_e": round(e, 3), "utm_n": round(n, 3),
            "local_x": round(x, 2), "local_y": round(y, 2),
            "district": NAME_FA,
            "building_id": b.get("id"),
        }
        f = {"type": "Feature", "id": tid, "properties": props,
             "geometry": {"type": "Point", "coordinates": [round(lon, 7), round(lat, 7)]}}
        terminals.append(f)
        node_name[tid] = name
        term_records.append({"id": tid, "name": name, "cls": cls, "x": x, "y": y,
                             "lon": lon, "lat": lat, "b": b})

    # 3) Service ducts from each terminal to its nearest manhole.
    mh_list = list(mh_meta.values())
    for t in term_records:
        if not mh_list:
            break
        nearest = min(mh_list, key=lambda m: math.hypot(t["x"] - m["x"], t["y"] - m["y"]))
        add_channel(t["id"], nearest["id"],
                    [[t["lon"], t["lat"]], [nearest["lon"], nearest["lat"]]],
                    okind="terminal", dkind="manhole", prefix="SVC", nd=2, layout="H", ctype="زیرزمینی")

    # 4) Tie disconnected road components with deterministic short ducts.
    def components():
        seen, comps = set(), []
        for start in adj:
            if start in seen:
                continue
            q, comp = deque([start]), []
            seen.add(start)
            while q:
                x = q.popleft()
                comp.append(x)
                for y, _cid, _ln in adj[x]:
                    if y not in seen:
                        seen.add(y)
                        q.append(y)
            comps.append(comp)
        return comps
    comps = components()
    if len(comps) > 1:
        comps.sort(key=lambda c: -sum(1 for x in c if x.startswith("MH:")))
        base = set(comps[0])
        for comp in comps[1:]:
            mh_base = [x for x in base if x in mh_meta]
            mh_other = [x for x in comp if x in mh_meta]
            if not mh_base or not mh_other:
                continue
            best = None
            for a in mh_base:
                ma = mh_meta[a]
                for b in mh_other:
                    mb = mh_meta[b]
                    d = math.hypot(ma["x"] - mb["x"], ma["y"] - mb["y"])
                    if best is None or d < best[0]:
                        best = (d, a, b)
            if best:
                _d, a, b = best
                add_channel(a, b, [[mh_meta[a]["lon"], mh_meta[a]["lat"]],
                                   [mh_meta[b]["lon"], mh_meta[b]["lat"]]],
                            prefix="TIE", nd=3, layout="H", ctype="بتنی")
                base |= set(comp)

    # Shortest channel path between two terminal ids.
    def path_between(a, b):
        if a == b:
            return None
        prev = {a: (None, None, 0.0)}
        q = deque([a])
        while q:
            x = q.popleft()
            if x == b:
                break
            for y, cid, ln in adj.get(x, []):
                if y not in prev:
                    prev[y] = (x, cid, ln)
                    q.append(y)
        if b not in prev:
            return None
        path, total, x = [], 0.0, b
        while x != a:
            px, cid, ln = prev[x]
            path.append(cid)
            total += ln
            x = px
        path.reverse()
        return path, total

    cables, sim_cables = [], {}
    t_by_id = {t["id"]: t for t in term_records}

    def add_cable(a, b, kind, cores):
        res = path_between(a["id"], b["id"])
        if not res:
            return False
        path, total = res
        idx = len(cables)
        cables.append({
            "kind": kind, "cores": cores,
            "start": a["name"], "end": b["name"],
            "no": idx + 1,
            "cable_id": f"IFC-CBL-{idx + 1:04d}",
            "length_m": round(total, 1),
            "cable_type": "خارجی",
            "sheet": "کابل مخابراتی",
            "district": NAME_FA,
        })
        sim_cables[str(idx)] = {"s": a["id"], "e": b["id"],
                                "ch": path, "len": round(total, 1)}
        return True

    fdh = next((t for t in term_records if t["cls"] == "FDH"), term_records[0])
    fdt_records = [t for t in term_records if t["cls"] == "FDT"]
    fat_records = [t for t in term_records if t["cls"] == "FAT"]
    routed = set()
    for fdt in fdt_records:
        if add_cable(fdh, fdt, "fiber", 48):
            routed.add(fdt["id"])
    for i, a in enumerate(fdt_records):
        b = fdt_records[(i + 1) % len(fdt_records)]
        if a is not b:
            add_cable(a, b, "fiber", 24)
    for fat in fat_records:
        if fdt_records:
            nearest = sorted(fdt_records, key=lambda t: math.hypot(fat["x"] - t["x"], fat["y"] - t["y"]))
            for fdt in nearest[:2]:
                if add_cable(fdt, fat, "fiber", 24):
                    routed.add(fat["id"])
        else:
            add_cable(fdh, fat, "fiber", 24)
    # Local copper mesh between adjacent FATs for alternative paths.
    for i, a in enumerate(fat_records):
        near = sorted((t for t in fat_records if t is not a),
                      key=lambda t: math.hypot(a["x"] - t["x"], a["y"] - t["y"]))
        if near:
            add_cable(a, near[0], "copper", 50)
    # Guarantee every terminal appears in at least one cable.
    for t in term_records:
        if t["id"] in routed:
            continue
        if add_cable(fdh, t, "fiber", 12):
            routed.add(t["id"])

    quality = {
        "manholes": len(mh_features), "terminals": len(terminals),
        "channels": len(channel_features), "cables": len(cables),
        "routed_cables": len(sim_cables),
        "note": "شبکهٔ مخابراتی مختص همین محدوده، مولد بر گراف معابر OSM.",
    }
    meta = {
        "name": "شبکهٔ مخابراتی شهرک علمی تحقیقاتی اصفهان",
        "target": NAME_FA, "target_en": NAME_EN,
        "source": "site-specific telecom generator",
        "method": "manholes on clipped OSM road graph + terminals on building centroids + meshed FDH/FDT/FAT cables",
        "generated": time.strftime("%Y-%m-%d"), "seed": SEED,
        "counts": quality,
        "note": "این شبکه نقشهٔ برداشت‌شدهٔ واقعی نیست؛ توپولوژی برای تحلیل قطع و مسیر جایگزین است.",
    }
    raw = {"manholes": mh_features, "terminals": terminals, "channels": channel_features}
    bundle = {
        "manholes": {"type": "FeatureCollection", "features": mh_features},
        "terminals": {"type": "FeatureCollection", "features": terminals},
        "channels": {"type": "FeatureCollection", "features": channel_features},
        "cables": cables,
        "layouts": layouts,
        "quality": quality,
        "sim": {"note": meta["note"], "seed": SEED, "buildings": [],
                "cables": sim_cables, "name_map": {}},
        "relocation": meta,
    }
    with open(OUT_TELECOM, "w", encoding="utf-8", newline="\n") as f:
        json.dump(raw, f, ensure_ascii=False, separators=(",", ":"))
    with open(OUT_BUNDLE, "w", encoding="utf-8", newline="\n") as f:
        f.write("window.DATA=")
        json.dump(bundle, f, ensure_ascii=False, separators=(",", ":"))
        f.write(";\n")
    with open(OUT_TELECOM_META, "w", encoding="utf-8", newline="\n") as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)
    print("Telecom: %d manholes, %d terminals, %d channels, %d routed cables" %
          (len(mh_features), len(terminals), len(channel_features), len(sim_cables)), flush=True)
    return meta


def build_telecom_utility(ctx, out):
    """Expose the generated site telecom network as a CITY utility for analysis.

    The detailed 2D/3D rendering remains in the v2 telecom layers.  This record
    supplies topology, node/line metadata, building services and conflicts.
    """
    path = OUT_TELECOM
    if not os.path.exists(path):
        return {"label": "مخابرات", "color": UTIL_COLOR["telecom"], "lines": [], "nodes": [], "services": []}, []
    raw = json.load(open(path, encoding="utf-8"))
    lon0 = (WEST + EAST) / 2
    lat0 = (SOUTH + NORTH) / 2
    mh = raw.get("manholes", [])
    ch = raw.get("channels", [])
    tm = raw.get("terminals", [])

    nodes = []
    by_node = {}
    for f in mh:
        p = (f.get("geometry") or {}).get("coordinates")
        if not p:
            continue
        pr = f.get("properties", {})
        n = {
            "id": "N:telecom:" + str(pr.get("asset_id") or f.get("id")),
            "utility": "telecom",
            "type": "node",
            "subtype": "منهول مخابرات",
            "name": pr.get("name") or f.get("id"),
            "lon": round(p[0], 7),
            "lat": round(p[1], 7),
            "depth": 0.90,
            "degree": 0,
            "source": False,
            "attrs": {"ducts": pr.get("n_ducts"), "code": pr.get("type_code"), "status": "در مدار"},
        }
        nodes.append(n)
        by_node[n["id"]] = n
    for f in tm:
        p = (f.get("geometry") or {}).get("coordinates")
        if not p:
            continue
        pr = f.get("properties", {})
        n = {
            "id": "N:telecom:" + str(pr.get("asset_id") or f.get("id")),
            "utility": "telecom",
            "type": "node",
            "subtype": "ترمینال مخابرات",
            "name": pr.get("name") or f.get("id"),
            "lon": round(p[0], 7),
            "lat": round(p[1], 7),
            "depth": 0.65,
            "degree": 0,
            "source": True,
            "attrs": {
                "ducts": pr.get("n_ducts"),
                "layout": pr.get("layout"),
                "status": "در مدار",
                "terminal_class": pr.get("terminal_class"),
                "legacy_name": pr.get("legacy_name"),
            },
        }
        nodes.append(n)
        by_node[n["id"]] = n

    lines = []
    for f in ch:
        g = f.get("geometry") or {}
        if g.get("type") != "LineString" or len(g.get("coordinates", [])) < 2:
            continue
        pr = f.get("properties", {})
        a = "N:telecom:" + str(pr.get("origin_id") or "")
        b = "N:telecom:" + str(pr.get("dest_id") or "")
        if a not in by_node or b not in by_node:
            continue
        by_node[a]["degree"] += 1
        by_node[b]["degree"] += 1
        depth = 0.95
        if pr.get("depth_min_mm") is not None:
            depth = max(0.45, min(1.6, float(pr["depth_min_mm"]) / 1000.0))
        lines.append({
            "id": "L:telecom:" + str(pr.get("asset_id") or f.get("id")),
            "utility": "telecom",
            "type": "line",
            "subtype": pr.get("channel_type") or "کانال مخابراتی",
            "name": f"کانال {pr.get('name') or f.get('id')}",
            "from": a,
            "to": b,
            "depth": round(depth, 2),
            "length": round(line_length(g["coordinates"]), 1),
            "corridor": "",
            "road_class": "",
            "geometry": g["coordinates"],
            "attrs": {
                "kind": "کانال مخابراتی",
                "ducts": pr.get("n_ducts"),
                "material": pr.get("channel_type"),
                "duct_size": pr.get("duct_size"),
            },
        })

    # Building service connections: nearest telecom node within 140 m.
    node_xy = [(n["id"], *local_xy(n["lon"], n["lat"], lon0, lat0)) for n in nodes]
    services = []
    for b in ctx.get("buildings", []):
        bx, by = local_xy(b["cen"][0], b["cen"][1], lon0, lat0)
        best, bestd = None, 1e18
        for nid, nx, ny in node_xy:
            d = math.hypot(nx - bx, ny - by)
            if d < bestd:
                bestd, best = d, nid
        if best and bestd <= 140 and (h32("tsvc", b["id"]) % 100) < 35:
            b.setdefault("services", {})["telecom"] = best
            np = by_node[best]
            services.append({
                "id": f"S:telecom:{b['id']}",
                "utility": "telecom",
                "building": b["id"],
                "node": best,
                "depth": np["depth"],
                "geometry": [[b["cen"][0], b["cen"][1]], [np["lon"], np["lat"]]],
            })

    telecom = {
        "label": "مخابرات",
        "color": UTIL_COLOR["telecom"],
        "lines": lines,
        "nodes": nodes,
        "services": services,
        "detail": "generated",
        "visual": False,
        "source": "Site-specific telecom network (generated on OSM road graph)",
    }

    # Conflicts between the generated telecom ducts and the synthetic networks.
    conflicts = []
    seen = set()
    tel_xy = []
    for line in lines:
        pts = [local_xy(p[0], p[1], lon0, lat0) for p in line["geometry"]]
        tel_xy.append((line, pts))
    for other_u in GENERATED_UTILITIES:
        for oline in out.get(other_u, {}).get("lines", []):
            opts = [local_xy(p[0], p[1], lon0, lat0) for p in oline.get("geometry", [])]
            if len(opts) < 2:
                continue
            hit = None
            for tline, tpts in tel_xy:
                for i in range(len(tpts) - 1):
                    for j in range(len(opts) - 1):
                        p = _seg_intersection(tpts[i], tpts[i + 1], opts[j], opts[j + 1])
                        if p is None and _seg_distance(tpts[i], tpts[i + 1], opts[j], opts[j + 1]) < 1.0:
                            p = ((tpts[i][0] + opts[j][0]) / 2, (tpts[i][1] + opts[j][1]) / 2)
                        if p is not None:
                            clr = abs(float(tline.get("depth", 0.95)) - float(oline.get("depth", 1.5)))
                            key = (round(p[0], 0), round(p[1], 0), tuple(sorted(("telecom", other_u))))
                            if key in seen:
                                continue
                            seen.add(key)
                            hit = (p, tline, oline, clr)
                            break
                    if hit:
                        break
                if hit:
                    break
            if not hit:
                continue
            p, tline, oline, clr = hit
            q = from_local_xy(p[0], p[1], lon0, lat0)
            conflicts.append({
                "id": f"C{len(conflicts) + 1}",
                "utilities": ["telecom", other_u],
                "asset_a": tline["id"],
                "asset_b": oline["id"],
                "lon": round(q[0], 7),
                "lat": round(q[1], 7),
                "clearance_m": round(clr, 2),
                "severity": "بالا" if clr < 0.20 else "متوسط",
                "rule": "حداقل فاصله عمودی ۰٫۲۵ متر",
            })
            if len(conflicts) >= 45:
                break
        if len(conflicts) >= 45:
            break
    return telecom, conflicts


def build_utilities(ctx, nodes):
    lon0 = (WEST + EAST) / 2
    lat0 = (SOUTH + NORTH) / 2
    all_edges = ctx["road_edges"]
    major = [e for e in all_edges if e["class"] in {"motorway", "trunk", "primary", "secondary", "tertiary"}]
    if not major:
        major = all_edges[: max(1, len(all_edges) // 3)]
    cover = {"telecom": 40, "water": 32, "electricity": 28, "gas": 28}
    out = {}
    rng = random.Random(SEED)
    utils_edges = {}

    for u in GENERATED_UTILITIES:
        selected = list(major)
        seen = {e["id"] for e in selected}
        for e in all_edges:
            if e["id"] in seen:
                continue
            if e["class"] not in {"unclassified", "residential", "living_street", "pedestrian", "service"}:
                continue
            if (h32("sel", u, e["id"]) % 100) < cover[u]:
                selected.append(e)
                seen.add(e["id"])
        selected = largest_component(selected)
        if len(selected) < 25:
            selected = largest_component(all_edges)
        # de-duplicate exact geometric duplicates while preserving connectivity
        uniq = {}
        for e in selected:
            key = (min(e["a"], e["b"]), max(e["a"], e["b"]),
                   round(e["length"], 1))
            uniq.setdefault(key, e)
        selected = list(uniq.values())
        utils_edges[u] = selected

        edge_ids = set()
        for e in selected:
            edge_ids.add(e["a"]); edge_ids.add(e["b"])
        degree = defaultdict(int)
        for e in selected:
            degree[e["a"]] += 1
            degree[e["b"]] += 1
        # source node: highest degree near the centre, else highest degree
        def score(nid):
            p = nodes[nid]
            cx, cy = local_xy(p[0], p[1], lon0, lat0)
            return degree[nid] * 1000 - math.hypot(cx, cy)
        source_nodes = sorted(edge_ids, key=score, reverse=True)[:2]

        line_assets = []
        node_assets = []
        for e in selected:
            h = hh("line", u, e["id"])
            dmin, dmax = UTIL_DEPTH[u]
            depth = dmin + (dmax - dmin) * h
            geom = offset_line(e["line"], UTIL_OFFSET[u], lon0, lat0)
            if u == "telecom":
                kind = "فایبر" if h < 0.68 else "مسی"
                attr = {"kind": kind, "capacity": 24 + (h32("cap", e["id"]) % 96),
                        "ducts": 1 + (h32("duct", e["id"]) % 6), "diameter_mm": 110 if kind == "فایبر" else 50}
            elif u == "water":
                attr = {"kind": "لوله آب", "diameter_mm": [110, 160, 200, 250, 315, 400][h32("wd", e["id"]) % 6],
                        "material": ["چدن", "فولاد", "پلی‌اتیلن"][h32("wm", e["id"]) % 3],
                        "pressure_bar": round(2.0 + h * 2.5, 1)}
            elif u == "electricity":
                attr = {"kind": "فیدر ۲۰ کیلوولت" if h < 0.35 else "شبکه فشار ضعیف",
                        "voltage_kv": 20 if h < 0.35 else 0.4,
                        "cable_type": "XLPE" if h < 0.35 else "NYY",
                        "capacity_a": 200 + (h32("amp", e["id"]) % 400)}
            else:
                attr = {"kind": "لوله گاز", "diameter_mm": [63, 90, 110, 160, 200][h32("gd", e["id"]) % 5],
                        "material": "پلی‌اتیلن", "pressure_bar": [0.06, 0.1, 0.25, 1.0][h32("gp", e["id"]) % 4]}
            line_assets.append({
                "id": f"L:{u}:{e['id']}",
                "utility": u,
                "type": "line",
                "subtype": attr["kind"],
                "name": e["name"] or f"{UTIL_LABEL[u]} - {e['id']}",
                "from": f"N:{u}:{e['a']}",
                "to": f"N:{u}:{e['b']}",
                "depth": round(depth, 2),
                "length": e["length"],
                "corridor": e["road"],
                "road_class": e["class"],
                "geometry": geom,
                "attrs": attr,
            })

        for nid in edge_ids:
            h = hh("node", u, nid)
            dmin, dmax = UTIL_DEPTH[u]
            depth = round(dmin + (dmax - dmin) * h, 2)
            p = nodes[nid]
            if u == "telecom":
                ntype = "منهول" if h < 0.82 else ("کابینت مخابراتی" if h < 0.96 else "ترمینال")
            elif u == "water":
                ntype = "اتاقک شیر" if h < 0.66 else ("شیر" if h < 0.9 else "هیدرانت")
            elif u == "electricity":
                ntype = "چاه بازدید" if h < 0.62 else ("جعبه توزیع" if h < 0.9 else "ترانسفورماتور")
            else:
                ntype = "شیر گاز" if h < 0.62 else ("اتاقک فشار" if h < 0.9 else "تنظیم‌کننده")
            if nid in source_nodes:
                ntype = {"telecom": "مرکز مخابرات", "water": "ایستگاه پمپاژ",
                         "electricity": "پست برق", "gas": "ایستگاه تقلیل فشار"}[u]
            node_assets.append({
                "id": f"N:{u}:{nid}",
                "utility": u,
                "type": "node",
                "subtype": ntype,
                "name": f"{UTIL_LABEL[u]} - {ntype} {len(node_assets) + 1}",
                "lon": round(p[0], 7),
                "lat": round(p[1], 7),
                "depth": depth,
                "degree": degree[nid],
                "source": nid in source_nodes,
                "attrs": {"status": "در مدار", "owner": "نمونه"} if nid in source_nodes else {"status": "در مدار"},
            })

        # service connections: nearest node for every building (within 120m)
        services = []
        node_xy = []
        node_by_id = {}
        for n in node_assets:
            x, y = local_xy(n["lon"], n["lat"], lon0, lat0)
            node_xy.append((n["id"], x, y))
            node_by_id[n["id"]] = n
        for b in ctx["buildings"]:
            bx, by = local_xy(b["cen"][0], b["cen"][1], lon0, lat0)
            best = None
            bestd = 1e18
            for nid, nx, ny in node_xy:
                d = math.hypot(nx - bx, ny - by)
                if d < bestd:
                    bestd = d
                    best = nid
            if best is None or bestd > 120:
                continue
            b.setdefault("services", {})[u] = best
            if (h32("svc", u, b["id"]) % 100) < 28:
                np = node_by_id[best]
                services.append({
                    "id": f"S:{u}:{b['id']}",
                    "utility": u,
                    "building": b["id"],
                    "node": best,
                    "depth": np["depth"],
                    "geometry": [[b["cen"][0], b["cen"][1]], [np["lon"], np["lat"]]],
                })

        out[u] = {
            "label": UTIL_LABEL[u],
            "color": UTIL_COLOR[u],
            "lines": line_assets,
            "nodes": node_assets,
            "services": services,
        }

    # Conflicts at shared road nodes (crossings / insufficient vertical clearance)
    conflicts = []
    seen = set()
    for nid in {n for u in GENERATED_UTILITIES for e in utils_edges[u] for n in (e["a"], e["b"])}:
        present = []
        for u in GENERATED_UTILITIES:
            for nasset in out[u]["nodes"]:
                if nasset["id"].endswith(":" + nid):
                    present.append(nasset)
                    break
        if len(present) < 2:
            continue
        best = None
        for i in range(len(present)):
            for j in range(i + 1, len(present)):
                a, b = present[i], present[j]
                clr = abs(a["depth"] - b["depth"])
                if best is None or clr < best[0]:
                    best = (clr, a, b)
        if best and best[0] < 0.22:
            clr, a, b = best
            key = tuple(sorted((a["utility"], b["utility"]))) + (nid,)
            if key in seen:
                continue
            seen.add(key)
            p = nodes[nid]
            conflicts.append({
                "id": f"C{len(conflicts)+1}",
                "utilities": [a["utility"], b["utility"]],
                "asset_a": a["id"],
                "asset_b": b["id"],
                "lon": round(p[0], 7),
                "lat": round(p[1], 7),
                "clearance_m": round(clr, 2),
                "severity": "بالا" if clr < 0.10 else "متوسط",
                "rule": "حداقل فاصله عمودی ۰٫۲۵ متر",
            })
    conflicts = conflicts[:40]

    telecom, tconf = build_telecom_utility(ctx, out)
    out["telecom"] = telecom
    utils_edges["telecom"] = [{"a": l["from"], "b": l["to"], "length": l["length"]}
                              for l in telecom["lines"]]
    conflicts = (conflicts + tconf)[:40]
    for _i, _c in enumerate(conflicts, 1):
        _c["id"] = f"C{_i}"

    # QA per utility
    qa = {"utilities": {}, "seed": SEED}
    for u in UTIL_ORDER:
        edges = utils_edges[u]
        comps = connected_components(edges)
        qa["utilities"][u] = {
            "label": UTIL_LABEL[u],
            "lines": len(out[u]["lines"]),
            "nodes": len(out[u]["nodes"]),
            "services": len(out[u]["services"]),
            "components": len(comps),
            "largest_component_edges": max((len(c) for c in comps), default=0),
            "length_km": round(sum(e["length"] for e in edges) / 1000.0, 2),
            "source_nodes": sum(1 for n in out[u]["nodes"] if n["source"]),
        }
    qa["conflicts"] = len(conflicts)
    return out, conflicts, qa


def main():
    files = fetch_osm()
    nodes, ways, relations = parse_osm(files)
    print(f"OSM: {len(nodes)} nodes, {len(ways)} ways, {len(relations)} relations", flush=True)
    ctx = extract_context(nodes, ways, relations)
    ctx["trees"] = extract_trees(files)
    # The supplied polygon is the authoritative boundary; clip all OSM context
    # before any site fabric or utility is generated.
    ctx = clip_context(ctx, nodes)
    ctx["buildings"] = generate_site_buildings(ctx)
    print(f"Site buildings generated: {len(ctx['buildings'])}", flush=True)
    ctx["buildings"] = [b for b in ctx["buildings"]
                        if point_in_boundary(b["cen"][0], b["cen"][1])]
    ctx["roads"] = [r for r in ctx["roads"]
                    if point_in_boundary(r["line"][len(r["line"]) // 2][0],
                                         r["line"][len(r["line"]) // 2][1])]
    keep_roads = {r["id"] for r in ctx["roads"]}
    ctx["road_edges"] = [e for e in ctx["road_edges"] if e["road"] in keep_roads]
    ctx["water_lines"] = [w for w in ctx["water_lines"]
                          if any(point_in_boundary(p[0], p[1]) for p in w["line"])]
    # limit context to keep the single-file build responsive
    ctx["buildings"].sort(key=lambda b: (not b["landmark"], b["source"] == "SITE", -b["area"]))
    ctx["buildings"] = ctx["buildings"][:320]
    ctx["roads"].sort(key=lambda r: (-r["length"]))
    ctx["roads"] = ctx["roads"][:900]
    # keep road edges whose road survived
    keep_r = {r["id"] for r in ctx["roads"]}
    ctx["road_edges"] = [e for e in ctx["road_edges"] if e["road"] in keep_r]
    landmarks = [b for b in ctx["buildings"] if b["landmark"]]
    print(f"Context: {len(ctx['buildings'])} buildings, {len(ctx['roads'])} roads, "
          f"{len(ctx['water_lines'])} water lines, {len(ctx['parks'])} parks, "
          f"{len(landmarks)} landmarks", flush=True)

    telecom_meta = generate_telecom(ctx, nodes)
    utilities, conflicts, qa = build_utilities(ctx, nodes)

    lon0 = (WEST + EAST) / 2
    lat0 = (SOUTH + NORTH) / 2
    meta = {
        "name": "WebGIS سه‌بعدی زیرساخت شهرک علمی تحقیقاتی اصفهان",
        "name_en": "Isfahan Science and Research Town 3D Utility WebGIS",
        "city": "اصفهان",
        "district": DISTRICT_LABEL,
        "generated": time.strftime("%Y-%m-%d"),
        "seed": SEED,
        "bbox": [round(v, 7) for v in DIST_BBOX],
        "center": [DIST_CENTER[0], DIST_CENTER[1]],
        "lon0": lon0, "lat0": lat0,
        "source_note": "Context: OpenStreetMap contributors, ODbL. Telecom, water, electricity and gas: site-specific model generated for this area.",
        "telecom_note": "شبکهٔ مخابراتی مدل مختص همین محدوده است و روی گراف معابر OSM تولید شده؛ نقشهٔ برداشت‌شدهٔ واقعی نیست.",
        "telecom": telecom_meta,
        "counts": {
            "buildings": len(ctx["buildings"]),            "roads": len(ctx["roads"]),
            "landmarks": len(landmarks),
            "utility_lines": sum(len(utilities[u]["lines"]) for u in UTIL_ORDER),
            "utility_nodes": sum(len(utilities[u]["nodes"]) for u in UTIL_ORDER),
            "service_lines": sum(len(utilities[u]["services"]) for u in UTIL_ORDER),
            "conflicts": len(conflicts),
            "telecom_manholes": sum(1 for n in utilities["telecom"]["nodes"] if not n.get("source")),
            "telecom_terminals": sum(1 for n in utilities["telecom"]["nodes"] if n.get("source")),
            "telecom_channels": len(utilities["telecom"]["lines"]),
        },
    }
    payload = {
        "meta": meta,
        "district": {"type": "Polygon", "coordinates": [[
            [round(p[0], 7), round(p[1], 7)] for p in BOUNDARY_CLOSED
        ]]},
        "buildings": ctx["buildings"],
        "roads": ctx["roads"],
        "water_lines": ctx["water_lines"],
        "water_polys": ctx["water_polys"],
        "parks": ctx["parks"],
        "trees": ctx["trees"],
        "utilities": utilities,
        "conflicts": conflicts,
        "qa": qa,
        "sources": [
            {"name": "OpenStreetMap", "license": "ODbL", "url": "https://www.openstreetmap.org/copyright"},
            {"name": "Site-specific telecom/utility generator", "license": "internal", "url": ""},
        ],
    }
    # Drop empty building services from the serialized payload? Keep them: outage uses them.
    with open(OUT_JS, "w", encoding="utf-8", newline="\n") as f:
        f.write("window.CITY = ")
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
        f.write(";\n")
        f.write("if(window.DATA&&window.DATA.sim){window.DATA.sim.buildings=window.CITY.buildings.map(function(b){return {id:b.id,name:b.name,type:b.type,h:b.height,ring:b.ring}});window.DATA.city=CITY;}\n")
    with open(OUT_META, "w", encoding="utf-8", newline="\n") as f:
        json.dump({"meta": meta, "qa": qa}, f, ensure_ascii=False, indent=2)
    print(f"wrote {OUT_JS} ({os.path.getsize(OUT_JS)/1e6:.1f} MB)", flush=True)
    print(json.dumps(meta["counts"], ensure_ascii=False, indent=2), flush=True)
    print(json.dumps(qa, ensure_ascii=False, indent=2), flush=True)


if __name__ == "__main__":
    main()
