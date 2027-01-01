"""Draws the iPhone launch images in public/splash/ and the wordmark used in index.html.

The launch image is what iOS shows while the Home Screen app starts. It has to match the
splash in index.html pixel for pixel, so the hand-over from iOS to the page doesn't jump.
Run after changing the icon, the wordmark or the paper colours:

    pip install fonttools brotli uharfbuzz pillow
    python3 scripts/make-splash.py            # writes public/splash/*.png, prints the SVG
    python3 scripts/make-splash.py --before   # also draws the old boot screen, for comparison
"""
import io, os, re, sys
import uharfbuzz as hb
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FONT = os.path.join(ROOT, 'node_modules/@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2')
OUT = os.path.join(ROOT, 'public/splash')

# Same values as src/tokens.css (--color-paper, --color-ink) and public/favicon.svg.
PAPER = {'light': '#fcfcfd', 'dark': '#0b0b0d'}
INK = {'light': '#181614', 'dark': '#f0eeec'}
ICON = ('#0b0b0d', '#33333b', '#69e2b2')  # base, their bubble, my bubble (pine)
ICON_EDGE = '#2c2c33'

# Layout in CSS px, shared with the #splash rules in index.html.
ICON_PX = 88
WORD_PX = 34        # wordmark font size
GAP_PX = 18         # icon to wordmark
TRACK = -0.02       # letter-spacing, em

# iPhones, portrait: CSS width, height, pixel ratio.
DEVICES = [
    (320, 568, 2), (375, 667, 2), (414, 736, 3), (360, 780, 3), (375, 812, 3), (414, 896, 2),
    (414, 896, 3), (390, 844, 3), (393, 852, 3), (402, 874, 3), (428, 926, 3), (430, 932, 3),
    (420, 912, 3), (440, 956, 3),
]


def wordmark():
    """'Backline' at weight 600 as glyph outlines: (svg path in font units, width, ascent, descent)."""
    font = TTFont(FONT)
    font = instantiateVariableFont(font, {'wght': 600})
    buf = io.BytesIO(); font.flavor = None; font.save(buf); data = buf.getvalue()
    face = hb.Face(data); hbf = hb.Font(face)
    b = hb.Buffer(); b.add_str('Backline'); b.guess_segment_properties(); hb.shape(hbf, b, {'kern': True})
    upem = font['head'].unitsPerEm
    gs = font.getGlyphSet(); order = font.getGlyphOrder()
    pen = SVGPathPen(gs)
    x = 0
    track = TRACK * upem
    for i, (info, pos) in enumerate(zip(b.glyph_infos, b.glyph_positions)):
        name = order[info.codepoint]
        # y down for SVG: flip around the baseline.
        gs[name].draw(TransformPen(pen, (1, 0, 0, -1, x + pos.x_offset, -pos.y_offset)))
        x += pos.x_advance + (track if i < len(b.glyph_infos) - 1 else 0)
    from fontTools.pens.boundsPen import BoundsPen
    bp = BoundsPen(gs); x = 0
    for i, (info, pos) in enumerate(zip(b.glyph_infos, b.glyph_positions)):
        gs[order[info.codepoint]].draw(TransformPen(bp, (1, 0, 0, -1, x + pos.x_offset, -pos.y_offset)))
        x += pos.x_advance + (track if i < len(b.glyph_infos) - 1 else 0)
    cmds = re.sub(r'-?\d+\.\d+', lambda m: ('%.1f' % float(m.group())).rstrip('0').rstrip('.'), pen.getCommands())
    return cmds, bp.bounds, upem, data


def rrect(d, box, r, fill):
    """Rounded box with corner radii (top-left, top-right, bottom-right, bottom-left)."""
    x0, y0, x1, y1 = box
    tl, tr, br, bl = r
    d.polygon([(x0 + tl, y0), (x1 - tr, y0), (x1, y0 + tr), (x1, y1 - br), (x1 - br, y1), (x0 + bl, y1), (x0, y1 - bl), (x0, y0 + tl)], fill=fill)
    for (cx, cy, rad, a) in [(x0 + tl, y0 + tl, tl, 180), (x1 - tr, y0 + tr, tr, 270), (x1 - br, y1 - br, br, 0), (x0 + bl, y1 - bl, bl, 90)]:
        if rad: d.pieslice([cx - rad, cy - rad, cx + rad, cy + rad], a, a + 90, fill=fill)


def draw_icon(size):
    """public/favicon.svg, drawn 4x larger then scaled down for smooth edges."""
    s = size * 4 / 100
    im = Image.new('RGBA', (size * 4, size * 4), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    rrect(d, (0, 0, 100 * s, 100 * s), (22 * s,) * 4, ICON_EDGE)
    rrect(d, (1.5 * s, 1.5 * s, 98.5 * s, 98.5 * s), (20.5 * s,) * 4, ICON[0])
    rrect(d, (19 * s, 27 * s, 69 * s, 51 * s), (12 * s, 12 * s, 12 * s, 6 * s), ICON[1])
    rrect(d, (34 * s, 55 * s, 81 * s, 73 * s), (9 * s, 12 * s, 6 * s, 9 * s), ICON[2])
    return im.resize((size, size), Image.LANCZOS)


def draw_text(ttf, text, px, color, scale, track):
    """Text image with harfbuzz positions and letter-spacing (PIL has no letter-spacing)."""
    from PIL import ImageFont
    f = ImageFont.truetype(io.BytesIO(ttf), round(px * scale))
    face = hb.Face(ttf); hbf = hb.Font(face)
    b = hb.Buffer(); b.add_str(text); b.guess_segment_properties(); hb.shape(hbf, b, {'kern': True})
    k = px * scale / 1000
    asc, desc = f.getmetrics()
    total = sum(p.x_advance for p in b.glyph_positions) * k + track * px * scale * (len(text) - 1)
    im = Image.new('RGBA', (int(total) + 8, asc + desc), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    x = 0
    for ch, p in zip(text, b.glyph_positions):
        d.text((x, 0), ch, font=f, fill=color)
        x += p.x_advance * k + track * px * scale
    return im, asc


def splash(w, h, dpr, scheme, ttf, bounds):
    """Icon over wordmark, the pair centred; the wordmark box is its ink box, as the SVG in index.html."""
    im = Image.new('RGB', (w * dpr, h * dpr), PAPER[scheme])
    icon = draw_icon(ICON_PX * dpr)
    word, _ = draw_text(ttf, 'Backline', WORD_PX, INK[scheme], dpr, TRACK)
    word = word.crop(word.getbbox())
    word_h = (bounds[3] - bounds[1]) / 1000 * WORD_PX * dpr
    group = ICON_PX * dpr + GAP_PX * dpr + word_h
    top = (h * dpr - group) / 2
    im.paste(icon, (round((w * dpr - icon.width) / 2), round(top)), icon)
    wt = top + ICON_PX * dpr + GAP_PX * dpr
    im.paste(word, (round((w * dpr - word.width) / 2), round(wt + (word_h - word.height) / 2)), word)
    return im


def before(w, h, dpr, scheme, ttf, bounds):
    """The old boot screen: the word Backline, 56px, centred."""
    im = Image.new('RGB', (w * dpr, h * dpr), PAPER[scheme])
    word, asc = draw_text(ttf, 'Backline', 56, INK[scheme], dpr, TRACK)
    im.paste(word, (round((w * dpr - (word.width - 8)) / 2), round((h * dpr - word.height) / 2)), word)
    return im


if __name__ == '__main__':
    path, bounds, upem, ttf = wordmark()
    os.makedirs(OUT, exist_ok=True)
    links = []
    for scheme in ('light', 'dark'):
        for w, h, dpr in DEVICES:
            name = f'{scheme}-{w}x{h}@{dpr}x.png'
            splash(w, h, dpr, scheme, ttf, bounds).save(os.path.join(OUT, name), optimize=True)
            links.append(f'<link rel="apple-touch-startup-image" href="/splash/{name}" media="(device-width: {w}px) and (device-height: {h}px) and (-webkit-device-pixel-ratio: {dpr}) and (orientation: portrait) and (prefers-color-scheme: {scheme})" />')
    if '--before' in sys.argv:
        for scheme in ('light', 'dark'):
            before(390, 844, 3, scheme, ttf, bounds).save(f'/tmp/before-{scheme}.png')
            splash(390, 844, 3, scheme, ttf, bounds).save(f'/tmp/after-{scheme}.png')
    print('\n'.join(links))
    x0, y0, x1, y1 = bounds  # y already flipped: y0 is the top
    print(f'\nwordmark viewBox="{x0:.0f} {y0:.0f} {x1 - x0:.0f} {y1 - y0:.0f}" height {(y1 - y0) / 1000 * WORD_PX:.2f}px width {(x1 - x0) / 1000 * WORD_PX:.2f}px')
    print(path)
