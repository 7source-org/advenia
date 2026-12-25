# Outfit Variable, for the browser

`Outfit-Variable.woff2` is what the app sends to the browser (`src/app/fonts.ts`): `Outfit-Variable.ttf` compressed, 45 KB instead
of 111 KB, with the same letters, weights and tables. Nothing is subset or changed. The PDFs do not use it: they embed the static
TTFs of this folder (`src/lib/pdf.ts`).

Outfit is Copyright 2021 The Outfit Project Authors, under the SIL Open Font License 1.1 ([`Outfit-OFL.txt`](Outfit-OFL.txt)).

To make it again, with [uv](https://docs.astral.sh/uv/), from the root of the repository:

```bash
uv run --no-project --with fonttools==4.69.1 --with brotli==1.2.0 \
    fonttools ttLib.woff2 compress -o src/fonts/Outfit-Variable.woff2 src/fonts/Outfit-Variable.ttf
```

The same TTF always gives the same file, byte for byte:

| File                    | SHA-256                                                            |
| ----------------------- | ------------------------------------------------------------------ |
| `Outfit-Variable.ttf`   | `fc7287273e66929776e2ba54f144fe699080bec29f61bf649d70d871468aeade` |
| `Outfit-Variable.woff2` | `ed629d88c2db8ace1b3ac85fbf1fe0223d7272defaa817d1955100101966f0fb` |
