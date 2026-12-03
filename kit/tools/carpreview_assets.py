#!/usr/bin/env python3
"""carpreview_assets.py - bakes the emulator's car-preview artwork (kit/emu/web/car/) out of the
   performance app's painted rear view (artwork/performance/assets/car-models/, transparent cutout).

   The painted car has its tail lamps drawn lit. The preview needs them dark, plus the light itself
   as a separate layer the page can fade in when the app's UDS writes light a lamp:

     rear-base.webp    the car with the lamp emission taken out (dark ruby lenses, the night look)
     rear-light.webp   the emission that was taken out, as an additive layer: screen-blended over
                       the base at opacity 1 it reproduces the painting exactly; the page scales
                       the opacity with how strongly the lamps are driven (parking dim, brake full)

   Run:  python3 kit/tools/carpreview_assets.py
"""
import os
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = os.path.join(ROOT, 'artwork', 'performance', 'assets', 'car-models', 'M340i_Blue.png')
OUT = os.path.join(ROOT, 'kit', 'emu', 'web', 'car')

# the horizontal bands the lamps live in (painted rows): the clusters' strips and the bumper reflectors.
# the plate recess in between is excluded so the plate's own red print keeps its ink.
def in_bands(x, y):
    return (395 <= y <= 535) or (540 <= y <= 620)

def in_plate(x, y):
    return 520 <= x <= 1020 and 380 <= y <= 545

def main():
    im = Image.open(SRC).convert('RGBA')
    w, h = im.size
    px = im.load()
    base = im.copy()
    bp = base.load()
    light = Image.new('RGB', (w, h), (0, 0, 0))
    lp = light.load()

    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            lum = max(r, g, b)
            wr = (r - b) / max(1, lum)      # normalized warmness: painted emission is warm (red .9+, the cream core .25+), the body's blue and the chrome's white stay out
            if in_bands(x, y) and not in_plate(x, y) and lum > 95 and r >= g and wr > 0.18:
                s = min(1.0, (lum - 95) / 110)
                damp = 1 - s * 0.9
                cool = 1 - s * 0.55       # green and blue fall harder: the cream-hot core cools back to ruby lens plastic
                nr, ng, nb = int(r * damp), int(g * damp * cool), int(b * damp * cool)
                bp[x, y] = (nr, ng, nb, a)
                er, eg, eb = r - nr, g - ng, b - nb   # what was taken out is the light the lamps pour into the paint
                if er > 2 or eg > 2 or eb > 2:
                    lp[x, y] = (er, eg, eb)

    os.makedirs(OUT, exist_ok=True)
    base.save(os.path.join(OUT, 'rear-base.webp'), 'WEBP', quality=88, method=6)
    light.save(os.path.join(OUT, 'rear-light.webp'), 'WEBP', quality=92, method=6)

    # measure where the emission actually is, for the page's overlay anchors (fractions of the canvas)
    lpx = light.load()
    def scan(x0, x1, y0, y1, thresh):
        xs, ys = [], []
        for yy in range(y0, y1):
            for xx in range(x0, x1):
                rr, gg, bb = lpx[xx, yy]
                if max(rr, gg, bb) > thresh:
                    xs.append(xx)
                    ys.append(yy)
        if not xs:
            return None
        return [round(min(xs) / w, 4), round(min(ys) / h, 4), round(max(xs) / w, 4), round(max(ys) / h, 4)]
    print('left strip  (frac):', scan(0, w // 2, 380, 540, 60))
    print('right strip (frac):', scan(w // 2, w, 380, 540, 60))
    print('reflectors  (frac):', scan(0, w, 540, 620, 60))
    print('done ->', OUT)

if __name__ == '__main__':
    main()


# --------------------------------------------------------------------------------------
# the front view: the vlights app's painted BMW_FRONT-VIEW.png (transparent cutout), its DRL
# strips drawn lit just like the rear's tail strips - same recipe, per side this time so the
# parking lamps can chase left/right:
#   front-base.webp     the car with the strip emission taken out (dark crystal headlamps)
#   front-drl-l.webp    the left headlight's emission as an additive layer
#   front-drl-r.webp    the right headlight's emission as an additive layer
FRONT_SRC = os.path.join(ROOT, 'apps', 'vlights', 'Icons', 'BMW_FRONT-VIEW.png')

# the headlight zones the angel-eye strips live in (full-res px of the 1535 x 1024 painting),
# measured off the y/x hot-pixel histograms: left cluster x 70-529, right x 1012-1465, strip band y 445-575.
def front_zone(x, y, x0, x1):
    return x0 <= x <= x1 and 445 <= y <= 575

def bake_front():
    im = Image.open(FRONT_SRC).convert('RGBA')
    w, h = im.size
    px = im.load()
    base = im.copy()
    bp = base.load()
    layers = {}
    for side, (x0, x1) in (('l', (70, 529)), ('r', (1012, 1465))):
        layer = Image.new('RGB', (w, h), (0, 0, 0))
        layers[side] = (layer, layer.load(), x0, x1)

    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            lum = min(r, g, b)          # the strips burn neutral white-cyan: every channel high
            for side, (layer, lp, x0, x1) in layers.items():
                if front_zone(x, y, x0, x1) and lum > 110:
                    s = min(1.0, (lum - 110) / 110)
                    keep = 1 - s * 0.86            # dim the emission back to dark crystal, keeping a ghost of the glass
                    nr, ng, nb = int(r * keep), int(g * keep), int(b * keep)
                    bp[x, y] = (nr, ng, nb, a)
                    er, eg, eb = r - nr, g - ng, b - nb
                    if er > 2 or eg > 2 or eb > 2:
                        lp[x, y] = (er, eg, eb)
                    break

    base.save(os.path.join(OUT, 'front-base.webp'), 'WEBP', quality=88, method=6)
    for side, (layer, lp, x0, x1) in layers.items():
        layer.save(os.path.join(OUT, 'front-drl-' + side + '.webp'), 'WEBP', quality=92, method=6)
    print('front baked ->', OUT)


if __name__ == '__main__':
    bake_front()
