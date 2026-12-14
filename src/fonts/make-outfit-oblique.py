# Makes Outfit-Oblique.ttf: Outfit-Regular.ttf with every point moved right by its height times tan(12 degrees).
# Run as Outfit-Oblique.md says. The widths, the kerning and the characters covered stay those of the Regular.
import math
from pathlib import Path

from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

DEGREES = 12
FONTS = Path(__file__).parent
SLANT = math.tan(math.radians(DEGREES))

font = TTFont(FONTS / "Outfit-Regular.ttf", recalcTimestamp=False)
glyphs = font["glyf"]

# Accented letters become outlines of their own, so that a part that is turned or scaled is slanted as it is drawn
outlines = {}
for name in font.getGlyphOrder():
    drawing = DecomposingRecordingPen(font.getGlyphSet())
    font.getGlyphSet()[name].draw(drawing)
    pen = TTGlyphPen(None)
    drawing.replay(TransformPen(pen, (1, 0, SLANT, 1, 0, 0)))
    outlines[name] = pen.glyph()
for name, outline in outlines.items():
    glyphs[name] = outline
    outline.recalcBounds(glyphs)
    font["hmtx"][name] = (font["hmtx"][name][0], getattr(outline, "xMin", 0))

# The points where a combining accent meets its letter
def slant_anchors(table, seen):
    if id(table) in seen or not hasattr(table, "__dict__"):
        return
    seen.add(id(table))
    if type(table).__name__ == "Anchor":
        table.XCoordinate = round(table.XCoordinate + table.YCoordinate * SLANT)
        return
    for value in list(vars(table).values()):
        for part in value if isinstance(value, list) else [value]:
            slant_anchors(part, seen)


font["GPOS"].table.ensureDecompiled(recurse=True)
slant_anchors(font["GPOS"].table, set())

# Hints were written for upright outlines
for table in ("fpgm", "prep", "cvt ", "gasp"):
    if table in font:
        del font[table]

font["post"].italicAngle = -DEGREES
font["hhea"].caretSlopeRise, font["hhea"].caretSlopeRun = 1000, round(1000 * SLANT)
font["head"].macStyle |= 1 << 1
font["OS/2"].fsSelection = (font["OS/2"].fsSelection & ~(1 << 6)) | 1 << 0 | 1 << 9
NAMES = {2: "Italic", 3: "1.100;frag;Outfit-Oblique", 4: "Outfit Oblique", 6: "Outfit-Oblique"}
for record in font["name"].names:
    if record.nameID in NAMES:
        record.string = NAMES[record.nameID]
    if record.nameID == 5:
        record.string = f"Version 1.100; Regular slanted {DEGREES} degrees for Advenia"

font.save(FONTS / "Outfit-Oblique.ttf")
