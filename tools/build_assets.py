"""Build JOY STUDIO web assets from the verified test-data environment.

Reads neutral 1600 px previews plus the original CR3/ARW files (for a ~50 %
decode used on export), and writes photos / thumbs / large + data.json.
The RAW originals are only read, never modified.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

from PIL import Image

SITE = Path(__file__).resolve().parents[1]
TEST = SITE.parent / "JOY_STUDIO_TEST_DATA"
sys.path.insert(0, str(TEST))

from joytest import rawio  # noqa: E402

ART = TEST / "TEST_REPORTS" / "artifacts"

PHOTOS = [
    ("r6_4659", "RAW/Canon_R6/4659/Canon - EOS R6 - 3:2.CR3",
     "preview_canon_r6_4659_canon_-_eos_r6_-_3_2.jpg"),
    ("r6_4660", "RAW/Canon_R6/4660/Canon - EOS R6 - 3:2.CR3",
     "preview_canon_r6_4660_canon_-_eos_r6_-_3_2.jpg"),
    ("r6_4661", "RAW/Canon_R6/4661/Canon - EOS R6 - 3:2.CR3",
     "preview_canon_r6_4661_canon_-_eos_r6_-_3_2.jpg"),
    ("r6_4662", "RAW/Canon_R6/4662/Canon - EOS R6 - 3:2.CR3",
     "preview_canon_r6_4662_1600.jpg"),
    ("eosr", "RAW/Other_Cameras/Canon-EOS-R.CR3",
     "preview_other_cameras_canon-eos-r.jpg"),
    ("a7iii", "RAW/Other_Cameras/Sony-a7III.ARW",
     "preview_other_cameras_sony-a7iii.jpg"),
    ("a6300_783", "RAW/Sony_A6300/783/Sony - ILCE-6300 - 12bit 12bit compressed (3:2).ARW",
     "preview_sony_a6300_783_sony_-_ilce-6300_-_12bit_12bit_compressed__3_2.jpg"),
    ("a6300_979", "RAW/Sony_A6300/979/Sony - ILCE-6300 - 14bit 14bit compressed (3:2).ARW",
     "preview_sony_a6300_979_1600.jpg"),
]

TITLES = {
    "r6_4659": "EOS R6 · 4659",
    "r6_4660": "EOS R6 · 4660",
    "r6_4661": "EOS R6 · 4661",
    "r6_4662": "EOS R6 · 4662",
    "eosr": "EOS R",
    "a7iii": "A7 III",
    "a6300_783": "a6300 · 783",
    "a6300_979": "a6300 · 979",
}


def fmt_shutter(s: float) -> str:
    if not s:
        return ""
    return f"1/{round(1 / s)}" if s < 1 else f"{s:.1f}s"


def main() -> None:
    meta = json.loads((TEST / "TEST_REPORTS" / "summary.json").read_text())
    by_file = {r["file"]: r for r in meta["raw"]["files"]}
    out = []
    for pid, raw_rel, preview_name in PHOTOS:
        src = ART / preview_name
        if not src.exists():
            raise SystemExit(f"missing preview: {src}")
        img = Image.open(src).convert("RGB")
        photo = SITE / "assets" / "photos" / f"{pid}.jpg"
        img.save(photo, quality=88, optimize=True, progressive=True)
        thumb = img.copy()
        thumb.thumbnail((560, 560), Image.LANCZOS)
        thumb.save(SITE / "assets" / "thumbs" / f"{pid}.jpg", quality=82, optimize=True)

        raw_path = TEST / raw_rel
        large = SITE / "assets" / "large" / f"{pid}.jpg"
        if not large.exists():
            arr = rawio.decode(raw_path, half_size=True, bps=8)
            rawio.save_image(arr, large, quality=90)

        m = by_file.get(raw_rel, {})
        out.append({
            "id": pid,
            "file": raw_rel,
            "title": TITLES[pid],
            "camera": m.get("camera", ""),
            "lens": m.get("lens", ""),
            "iso": int(m.get("iso") or 0),
            "shutter": m.get("shutter", "") or fmt_shutter(m.get("shutter_s") or 0),
            "aperture": m.get("aperture") or 0,
            "focal": m.get("focal") or 0,
            "width": m.get("width") or 0,
            "height": m.get("height") or 0,
            "mpx": m.get("mpx") or 0,
            "preview": f"assets/photos/{pid}.jpg",
            "thumb": f"assets/thumbs/{pid}.jpg",
            "large": f"assets/large/{pid}.jpg",
            "source": "rawsnap.org (CC0)",
        })
        print(f"{pid}: preview {img.size}, large {Image.open(large).size}")

    data = {
        "photos": out,
        "credit": "RAW samples from rawsnap.org / raw.pixls.us — CC0 1.0",
        "creditUrl": "https://rawsnap.org/",
    }
    (SITE / "assets" / "data.json").write_text(json.dumps(data, indent=2) + "\n")
    print(f"wrote {SITE / 'assets' / 'data.json'}")


if __name__ == "__main__":
    main()
