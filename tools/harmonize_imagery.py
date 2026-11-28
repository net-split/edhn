#!/usr/bin/env python3
"""Gleicht die gebackenen Ebenen farblich an (läuft nach bake_imagery.py auf den *_src.jpg).

1. l0 (Sentinel-2) bekommt global die Farbstatistik der DOP (l1) im Überlappungsbereich.
2. l1 und l2: Tiefpass-Farbe aus der gröberen Ebene, Details (Hochpass) aus dem eigenen Bild.
   Das entfernt Farbsprünge zwischen DOP-Befliegungsblöcken und macht Ebenenübergänge unsichtbar.
"""
import os, sys
import numpy as np
from PIL import Image, ImageFilter

D = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", "assets", "imagery")
SIZES = {"l0": 96.0, "l1": 20.0, "l2": 4.0}
OUTS = {"l0": [("hi", 2048), ("lo", 1024)], "l1": [("hi", 4096), ("md", 2048), ("lo", 1024)], "l2": [("hi", 4096), ("lo", 2048)]}
Q = {"hi": 78, "md": 80, "lo": 80}


def load(n):
    return Image.open(os.path.join(D, f"{n}_src.jpg")).convert("RGB")


def arr(im):
    return np.asarray(im, dtype=np.float32)


def crop_center(im, frac):
    w = im.width
    c = w * frac
    a = (w - c) / 2
    return im.crop((round(a), round(a), round(a + c), round(a + c)))


def blur(a, r):
    out = np.empty_like(a)
    for ch in range(3):
        im = Image.fromarray(np.clip(a[..., ch], 0, 255).astype(np.uint8))
        out[..., ch] = arr(im.filter(ImageFilter.GaussianBlur(r)))
    return out


def blur_f(a, r):
    # Blur für Float-Daten ohne Quantisierungsfehler: in zwei 8-bit-Hälften zerlegen
    hi = np.floor(a)
    return blur(hi, r) + blur((a - hi) * 255.0, r) / 255.0


def save(a, name):
    im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    for label, px in OUTS[name]:
        o = im if im.width == px else im.resize((px, px), Image.LANCZOS)
        p = os.path.join(D, f"{name}_{label}.webp")
        o.save(p, "WEBP", quality=Q[label], method=6)
        print(f"  {p}: {os.path.getsize(p) // 1024} KB")
    return im


l0, l1, l2 = load("l0"), load("l1"), load("l2")

# 1) l0 global an DOP anpassen (Statistik im gemeinsamen 20-km-Bereich)
ref = arr(l1.resize((512, 512), Image.LANCZOS))
cur = arr(crop_center(l0, SIZES["l1"] / SIZES["l0"]).resize((512, 512), Image.LANCZOS))
a0 = arr(l0)
for ch in range(3):
    m1, s1 = ref[..., ch].mean(), ref[..., ch].std()
    m0, s0 = cur[..., ch].mean(), cur[..., ch].std()
    a0[..., ch] = (a0[..., ch] - m0) * (s1 / max(1e-3, s0)) * 0.9 + m1
a0 = np.clip(a0, 0, 255)
l0m = save(a0, "l0")
print("l0 angeglichen")


def transfer(fine, coarse_img, frac, radius_px, contrast=False):
    """Tiefpass aus coarse (Ausschnitt frac, hochskaliert), Hochpass aus fine.
    contrast=True gleicht zusätzlich den lokalen Kontrast des Hochpasses an (gegen Blocknähte)."""
    px = fine.width
    low_t = crop_center(coarse_img, frac).resize((px, px), Image.BICUBIC)
    f = arr(fine)
    t = arr(low_t)
    hp = f - blur_f(f, radius_px)
    if contrast:
        lum = hp.mean(axis=2)
        e = np.sqrt(np.maximum(blur_f(np.repeat((lum ** 2 / 4.0)[..., None], 3, axis=2), radius_px * 1.5)[..., 0] * 4.0, 1e-3))
        target = float(np.median(e))
        k = np.clip(target / e, 0.65, 1.6)[..., None]
        hp = hp * k
    return hp + blur_f(t, radius_px)


# 2) l1: Farbe aus l0 (Radius ~ 0,9 km)
r1 = 0.9 / SIZES["l1"] * l1.width
a1 = transfer(l1, l0m, SIZES["l1"] / SIZES["l0"], r1, contrast=True)
l1m = save(a1, "l1")
print("l1 angeglichen")

# 3) l2: Farbe aus l1 (Radius ~ 250 m)
r2 = 0.25 / SIZES["l2"] * l2.width
a2 = transfer(l2, l1m, SIZES["l2"] / SIZES["l1"], r2)
save(a2, "l2")
print("l2 angeglichen")
