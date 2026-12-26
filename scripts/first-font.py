"""
The letters of the first screen, cut out of Geist and written into a
stylesheet: 4 KB that arrive with the page, so its first words need no second
trip and never change face. The whole font follows for everything else.

Run it again when the words of the first screen change. A letter that is
missing here is not lost, it only comes with the whole font.

  python3 scripts/first-font.py <Geist, latin, .woff2>

The font is in .next/static/media after a build. Needs fonttools and brotli.
"""
import base64
import io
import re
import sys

from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

# What the greeting says in story.ts, and the two buttons beside it. Its title is drawn by the pen.
GREETING = open("src/content/story.ts").read().split('id: "intro"', 1)[1].split("\n  },", 1)[0]
SAID = re.findall(r'^    (?:text|small): (["`])(.*)\1,$', GREETING, re.M)
assert len(SAID) == len(re.findall(r"^    (?:text|small):", GREETING, re.M)), "a line of the greeting is written in a way this does not read"
WORDS = "".join(s for _, s in SAID).replace("${_}", "\u00a0") + "Ask my AI anything" + "Scroll down"
# The weights they are set in: see dot.css.
LIGHT, BOLD = 470, 620
OUT = "src/components/dot/first-font.css"

font = TTFont(sys.argv[1])
o = Options()
o.layout_features = ["kern", "liga", "ccmp"]
o.hinting = False
o.notdef_outline = False
o.name_IDs = []
cut = Subsetter(o)
cut.populate(text=WORDS)
cut.subset(font)
font = instancer.instantiateVariableFont(font, {"wght": (LIGHT, BOLD)})
font.flavor = "woff2"
file = io.BytesIO()
font.save(file)

letters = sorted(set(WORDS))
data = base64.b64encode(file.getvalue()).decode()
codes = ", ".join(f"U+{ord(c):X}" for c in letters)
with open(OUT, "w") as css:
    css.write(
        f"/* Written by scripts/first-font.py: the {len(letters)} letters of the first screen, {len(file.getvalue())} bytes. */\n"
        f'@font-face {{ font-family: "Geist First"; font-weight: {LIGHT} {BOLD}; src: url(data:font/woff2;base64,{data}) format("woff2"); unicode-range: {codes}; }}\n'
        f'.dot-w[data-stop="intro"], .dot-cue, html:has(.dot) .ask-fab {{ font-family: "Geist First", var(--font-sans); }}\n'
    )
print(OUT, len(file.getvalue()), "bytes")
