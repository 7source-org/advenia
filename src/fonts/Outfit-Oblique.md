# Outfit Oblique

`Outfit-Oblique.ttf` is the italics of every PDF the app writes (`src/lib/pdf.ts`). Outfit has no italics of its own, so
this one is made from `Outfit-Regular.ttf`: every point of every letter moved right by its height times tan(12°). The
widths, the kerning and the characters covered are those of the Regular; the hints, written for upright letters, are out.

It is a modified version of Outfit, Copyright 2021 The Outfit Project Authors, under the same SIL Open Font License 1.1
([`Outfit-OFL.txt`](Outfit-OFL.txt)), which reserves no font name.

To make it again, with [uv](https://docs.astral.sh/uv/), from the root of the repository:

```bash
uv run --no-project --with fonttools==4.69.1 python src/fonts/make-outfit-oblique.py
```

The same Regular always gives the same file, byte for byte. Made from the Regular 1.100 in this folder:

| File                 | SHA-256                                                            |
| -------------------- | ------------------------------------------------------------------ |
| `Outfit-Regular.ttf` | `3b64ac4f6ab6a8eebddd4b0bc03c811c43602e11e176382ab0ee6be615ab861b` |
| `Outfit-Oblique.ttf` | `1bce2bb802931051acb9b328929fba79c33b5c4f723dc76e8be62e1344f83d4e` |
