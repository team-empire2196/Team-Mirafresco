#!/usr/bin/env python3
"""Prepare agent photos for the dashboard.

Usage:  python3 tools/prepare_photos.py photos.zip photos
        (or a folder instead of a zip)
- File name must be the Employee ID (EID), e.g. 20309748.jpeg  -> photos/20309748.jpg
- A file named "Team Leader" (any image type) becomes photos/team-leader.jpg
- Square crop around the face (OpenCV face detection when installed; otherwise
  an upper-centre crop), resized to 512x512, saved as JPEG.
- Writes photos/list.json so the website knows which photos exist.
Never matches photos by person name - only by EID in the file name.
Optional: --center EID=x,y,side  (fractions of width/height) to set a crop by hand.
"""
import sys, os, re, io, json, zipfile
from PIL import Image, ImageOps

SIZE = 512
args, manual, rest = [], {}, sys.argv[1:]
while rest:
    a = rest.pop(0)
    if a == '--center' and rest:          # --center 20309568=0.5,0.3,0.6
        k, v = rest.pop(0).split('=', 1)
        manual[k] = [float(x) for x in v.split(',')]
    else:
        args.append(a)
if len(args) < 2:
    sys.exit(__doc__)
src, out = args[0], args[1]
os.makedirs(out, exist_ok=True)

try:
    import cv2, numpy as np
    CASCADES = [c for c in (cv2.CascadeClassifier(os.path.join(cv2.data.haarcascades, n)) for n in
                ('haarcascade_frontalface_default.xml', 'haarcascade_frontalface_alt2.xml')) if not c.empty()]
    if not CASCADES:
        cv2 = None
except Exception:
    cv2 = None


def find_face(im):
    """Return (cx, cy, size) of the most likely face in pixels, or None."""
    if cv2 is None:
        return None
    scale = min(1.0, 1400 / max(im.size))
    small = im.resize((int(im.width * scale), int(im.height * scale))) if scale < 1 else im
    gray = cv2.equalizeHist(cv2.cvtColor(np.array(small), cv2.COLOR_RGB2GRAY))
    best = None
    for cas in CASCADES:
        faces, _, weights = cas.detectMultiScale3(gray, scaleFactor=1.05, minNeighbors=6,
                                                  minSize=(max(24, small.width // 40),) * 2, outputRejectLevels=True)
        for (x, y, w, h), wt in zip(faces, weights):
            # prefer big, confident faces in the upper 2/3 of the picture
            score = float(wt) * (w * h) ** 0.5 * (1.0 if y + h / 2 < small.height * 0.7 else 0.4)
            if best is None or score > best[0]:
                best = (score, (x + w / 2) / scale, (y + h / 2) / scale, w / scale)
    return best[1:] if best else None


def crop_square(im, key):
    W, H = im.size
    if key in manual:
        fx, fy, fs = manual[key]
        side = fs * min(W, H); cx, cy = fx * W, fy * H
    else:
        f = find_face(im)
        if f:
            cx, cy, fw = f
            side = min(max(fw * 3.2, min(W, H) * 0.22), min(W, H))
            # move down to include neck and shoulders, but keep the top of the head inside
            cy = min(cy + fw * 0.45, cy - fw * 1.05 + side / 2)
        else:                            # fallback: upper-centre square
            side = min(W, H); cx = W / 2; cy = side / 2 + (H - side) * 0.15
    side = min(side, W, H)
    left = min(max(cx - side / 2, 0), W - side)
    top = min(max(cy - side / 2, 0), H - side)
    return im.crop((int(left), int(top), int(left + side), int(top + side))).resize((SIZE, SIZE), Image.LANCZOS)


items = []
if zipfile.is_zipfile(src):
    z = zipfile.ZipFile(src)
    for n in z.namelist():
        if not n.endswith('/'):
            items.append((os.path.basename(n), lambda n=n: z.read(n)))
else:
    for n in os.listdir(src):
        p = os.path.join(src, n)
        if os.path.isfile(p):
            items.append((n, lambda p=p: open(p, 'rb').read()))
done, skipped = [], []
for name, read in items:
    m = re.match(r'^(\d{6,})\.(jpe?g|png|webp)$', name, re.I)
    if m:
        key = m.group(1)
    elif re.match(r'^(team[\s_-]*leader|tl)\.(jpe?g|png|webp)$', name, re.I):
        key = 'team-leader'
    else:
        skipped.append(name); continue
    try:
        im = ImageOps.exif_transpose(Image.open(io.BytesIO(read()))).convert('RGB')
        crop_square(im, key).save(os.path.join(out, key + '.jpg'), quality=86, optimize=True, progressive=True)
        done.append(key + '.jpg')
    except Exception as e:
        skipped.append(f'{name} ({e})')
existing = sorted(f for f in os.listdir(out) if re.match(r'^(\d+|team-leader)\.jpg$', f))
json.dump(existing, open(os.path.join(out, 'list.json'), 'w'))
print(f'Prepared {len(done)} photo(s); photos/list.json lists {len(existing)}.'
      + ('' if cv2 else ' (OpenCV not installed: used upper-centre crop instead of face detection)'))
if skipped: print('Skipped (name is not an EID):', ', '.join(skipped))
