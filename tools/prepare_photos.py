#!/usr/bin/env python3
"""Prepare agent photos for the dashboard.

Usage:  python3 tools/prepare_photos.py photos.zip photos
        (or a folder instead of a zip)
- File name must be the Employee ID (EID), e.g. 20309748.jpeg  -> photos/20309748.jpg
- Square centre crop, resized to 360x360, saved as JPEG.
- Writes photos/list.json so the website only loads photos that exist.
Never matches photos by name - only by EID in the file name.
"""
import sys, os, re, io, json, zipfile
from PIL import Image, ImageOps

src, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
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
    if not m:
        skipped.append(name); continue
    try:
        im = ImageOps.exif_transpose(Image.open(io.BytesIO(read()))).convert('RGB')
        im = ImageOps.fit(im, (360, 360), Image.LANCZOS, centering=(0.5, 0.4))
        im.save(os.path.join(out, m.group(1) + '.jpg'), quality=86, optimize=True)
        done.append(m.group(1) + '.jpg')
    except Exception as e:
        skipped.append(f'{name} ({e})')
existing = sorted(f for f in os.listdir(out) if re.match(r'^\d+\.jpg$', f))
json.dump(existing, open(os.path.join(out, 'list.json'), 'w'))
print(f'Prepared {len(done)} photo(s); photos/list.json lists {len(existing)}.')
if skipped: print('Skipped (name is not an EID):', ', '.join(skipped))
