#!/usr/bin/env python3
"""Backt die Luftbild-Texturen für die 3D-Ansicht (quadratisch, zentriert auf EDHN).

Projektion: lokal-lineare Lat/Lon-Abbildung wie in der Komponente
(x = dLon * 111.32 * cos(lat0), z = dLat * 110.574), daher Abruf in EPSG:4326.

Quellen (beide CC BY 4.0, Bearbeitung und Weitergabe mit Namensnennung erlaubt):
  - DOP20 Schleswig-Holstein: © GeoBasis-DE/LVermGeo SH/CC BY 4.0
  - Sentinel-2 cloudless 2016 by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016 & 2017)
Aufruf: python3 tools/bake_imagery.py [ausgabeordner]
"""
import io, math, os, sys, subprocess
from PIL import Image, ImageEnhance

LAT0, LON0 = 54.0787, 9.9405
KX = 111.32 * math.cos(math.radians(LAT0))
KZ = 110.574
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", "assets", "imagery")
os.makedirs(OUT, exist_ok=True)

DOP = "https://dienste.gdi-sh.de/WMS_SH_DOP20col_OpenGBD?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=sh_dop20_rgb&STYLES=&CRS=EPSG:4326&FORMAT=image/jpeg"
EOX = "https://tiles.maps.eox.at/wms?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=s2cloudless&STYLES=&CRS=EPSG:4326&FORMAT=image/jpeg"


def fetch(url):
    r = subprocess.run(["curl", "-sS", "-m", "180", "-w", "\n%{content_type}", url], capture_output=True, check=True)
    body, _, ctype = r.stdout.rpartition(b"\n")
    if not ctype.startswith(b"image/"):
        raise RuntimeError("Kein Bild: " + body[:300].decode("utf8", "replace"))
    return Image.open(io.BytesIO(body)).convert("RGB")


def bbox(size_km, x0=0.0, z0=0.0):
    """Quadrat (Kantenlänge size_km) um den Punkt (x0, z0) in km, als lat/lon."""
    h = size_km / 2
    lat_min = LAT0 - (z0 + h) / KZ
    lat_max = LAT0 - (z0 - h) / KZ
    lon_min = LON0 + (x0 - h) / KX
    lon_max = LON0 + (x0 + h) / KX
    return lat_min, lon_min, lat_max, lon_max


def get(base, size_km, px, tiles=1):
    """Holt ein Quadrat, bei tiles>1 als Kachelraster und setzt es zusammen."""
    img = Image.new("RGB", (px, px))
    step = size_km / tiles
    tpx = px // tiles
    for j in range(tiles):
        for i in range(tiles):
            x0 = -size_km / 2 + step * (i + 0.5)
            z0 = -size_km / 2 + step * (j + 0.5)
            la0, lo0, la1, lo1 = bbox(step, x0, z0)
            url = f"{base}&BBOX={la0:.7f},{lo0:.7f},{la1:.7f},{lo1:.7f}&WIDTH={tpx}&HEIGHT={tpx}"
            img.paste(fetch(url), (i * tpx, j * tpx))
            print(f"  Kachel {j * tiles + i + 1}/{tiles * tiles}", flush=True)
    return img


def save(img, name, sizes, quality=80):
    for label, px in sizes:
        im = img if img.width == px else img.resize((px, px), Image.LANCZOS)
        p = os.path.join(OUT, f"{name}_{label}.webp")
        im.save(p, "WEBP", quality=quality, method=6)
        print(f"  {p}: {os.path.getsize(p) // 1024} KB")


LAYERS = [
    # name, Quelle, Kantenlänge km, Abrufgröße px, Kacheln, Ausgaben
    ("l0", EOX, 96, 4096, 4, [("hi", 2048), ("lo", 1024)]),
    ("l1", DOP, 20, 4096, 1, [("hi", 4096), ("md", 2048), ("lo", 1024)]),
    ("l2", DOP, 4, 4096, 2, [("hi", 4096), ("lo", 2048)]),
]

if __name__ == "__main__":
    only = set(sys.argv[2:])
    for name, base, km, px, tiles, outs in LAYERS:
        if only and name not in only:
            continue
        print(f"{name}: {km} km, {px} px")
        img = get(base, km, px, tiles)
        if base is EOX:
            # Sentinel-2 ist etwas dunkler und blaustichiger als die DOP: leicht angleichen
            img = ImageEnhance.Brightness(img).enhance(1.12)
            img = ImageEnhance.Color(img).enhance(0.92)
        img.save(os.path.join(OUT, f"{name}_src.jpg"), quality=92)
        save(img, name, outs)
