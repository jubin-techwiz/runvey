# Builds the Runvey logo files in apps/web/public from the Tide palette, with the
# wordmark outlined from Inter (weight 650). Run from the repository root:
#   python3 -m venv .venv && .venv/bin/pip install fonttools brotli
#   .venv/bin/python docs/brand/make_logo.py \
#     apps/web/node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2 apps/web/public
import sys
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen

font_path, out_dir = sys.argv[1], sys.argv[2]
font = instantiateVariableFont(TTFont(font_path), {"wght": 650})
upm = font["head"].unitsPerEm
gs = font.getGlyphSet()
cmap = font.getBestCmap()
x_height = font["OS/2"].sxHeight

SIZE = 18.0             # wordmark font size, mark is 24 tall
scale = SIZE / upm
tracking = -0.02 * upm  # letter-spacing -0.02em, as on the brand board
baseline = 12 + x_height * scale / 2  # centre the x-height on the mark

pen = SVGPathPen(gs)
bounds = BoundsPen(gs)
x = 0.0
for ch in "runvey":
    name = cmap[ord(ch)]
    t = (scale, 0, 0, -scale, 32 + x * scale, baseline)
    gs[name].draw(TransformPen(pen, t))
    gs[name].draw(TransformPen(bounds, t))
    x += gs[name].width + tracking
word = pen.getCommands()
width = round(bounds.bounds[2] + 1)

def mark(tile, ink):
    return (f'<rect width="24" height="24" rx="6" fill="{tile}"/>'
            f'<path d="M6.5 18V13.5a2.5 2.5 0 0 1 2.5-2.5h6a2.5 2.5 0 0 0 2.5-2.5V6" fill="none" stroke="{ink}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>'
            f'<circle cx="6.5" cy="18" r="1.9" fill="{tile}" stroke="{ink}" stroke-width="1.8"/>'
            f'<circle cx="17.5" cy="6" r="2.3" fill="{ink}"/>')

def write(name, body, w, label):
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} 24" width="{w*2}" height="48" role="img" aria-label="{label}">'
           f'<title>{label}</title>{body}</svg>\n')
    open(f"{out_dir}/{name}", "w").write(svg)

# Tide light: accent #0b6e78, ink #ffffff, text #0f1a1f. Tide dark: accent #4fd1d9, ink #062a2e, text #e8eef0.
write("logo.svg", mark("#0b6e78", "#ffffff") + f'<path fill="#0f1a1f" d="{word}"/>', width, "Runvey")
write("logo-dark.svg", mark("#4fd1d9", "#062a2e") + f'<path fill="#e8eef0" d="{word}"/>', width, "Runvey")
write("logo-mark.svg", mark("#0b6e78", "#ffffff"), 24, "Runvey")
# The favicon follows the browser's colour scheme, so the tile stays visible on dark tab strips.
fav = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" role="img" aria-label="Runvey"><title>Runvey</title>'
       '<style>.t{fill:#0b6e78}.i{stroke:#ffffff}.d{fill:#ffffff}'
       '@media (prefers-color-scheme: dark){.t{fill:#4fd1d9}.i{stroke:#062a2e}.d{fill:#062a2e}}</style>'
       '<rect class="t" width="24" height="24" rx="6"/>'
       '<path class="i" d="M6.5 18V13.5a2.5 2.5 0 0 1 2.5-2.5h6a2.5 2.5 0 0 0 2.5-2.5V6" fill="none" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>'
       '<circle class="t i" cx="6.5" cy="18" r="1.9" stroke-width="1.8"/>'
       '<circle class="d" cx="17.5" cy="6" r="2.3"/></svg>\n')
open(f"{out_dir}/favicon.svg", "w").write(fav)
print("width", width, "baseline", round(baseline, 2))
