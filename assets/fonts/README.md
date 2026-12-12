# Web font subsets

How the fonts plainnib and its sample themes ship were made: Inter here, in `assets/fonts/`, and the fonts in each theme's `fonts/` folder under `themes/`. The commands below wrote them into a working folder's `out/` folder, from which they were copied here. They are not part of the npm package; only the font files and their licences are.

Latin subsets of five variable font families, cut as WOFF2 with fontTools `pyftsubset` from each project's latest GitHub release. All five are under the SIL Open Font License 1.1; each licence's text sits beside its font files, as `<family>-OFL.txt` (in `out/licences/` when the files were made).

## Files

Sizes are in KB of 1024 bytes.

| File | Size (KB) | Axes | Family name inside | Source file |
| --- | ---: | --- | --- | --- |
| inter.woff2 | 77.1 | opsz 14–32, wght 100–900 | Inter Variable | rsms/inter v4.1, `InterVariable.ttf` |
| inter-italic.woff2 | 84.2 | opsz 14–32, wght 100–900 | Inter Variable | rsms/inter v4.1, `InterVariable-Italic.ttf` |
| geist.woff2 | 28.5 | wght 100–900 | Geist | vercel/geist-font v1.10.0, `geist-font/Geist/variable/Geist[wght].ttf` |
| geist-italic.woff2 | 30.1 | wght 100–900 | Geist | vercel/geist-font v1.10.0, `geist-font/Geist/variable/Geist-Italic[wght].ttf` |
| geist-mono.woff2 | 22.7 | wght 100–900 | Geist Mono | vercel/geist-font v1.10.0, `geist-font/GeistMono/variable/GeistMono[wght].ttf` |
| geist-mono-italic.woff2 | 25.0 | wght 100–900 | Geist Mono | vercel/geist-font v1.10.0, `geist-font/GeistMono/variable/GeistMono-Italic[wght].ttf` |
| figtree.woff2 | 19.7 | wght 300–900 | Figtree | erikdkennedy/figtree v2.0.3, `figtree-2.0.3/fonts/variable/Figtree[wght].ttf` |
| figtree-italic.woff2 | 20.4 | wght 300–900 | Figtree | erikdkennedy/figtree v2.0.3, `figtree-2.0.3/fonts/variable/Figtree-Italic[wght].ttf` |
| space-grotesk.woff2 | 23.4 | wght 300–700 | Space Grotesk | floriankarsten/space-grotesk 2.0.0, `SpaceGrotesk-2.0.0/ttf/SpaceGrotesk[wght].ttf` |
| jetbrains-mono.woff2 | 41.4 | wght 100–800 | JetBrains Mono | JetBrains/JetBrainsMono v2.304, `fonts/variable/JetBrainsMono[wght].ttf` |
| jetbrains-mono-italic.woff2 | 43.1 | wght 100–800 | JetBrains Mono | JetBrains/JetBrainsMono v2.304, `fonts/variable/JetBrainsMono-Italic[wght].ttf` |

Every family in this set has an italic except Space Grotesk, which ships none and is used for headings only. Each output keeps all the axes, axis ranges, defaults and named instances of its source. The "family name inside" is the typographic family (name ID 16) where the font has one, otherwise name ID 1; in CSS the `font-family` in `@font-face` sets the name the page uses.

## Licences

| File | Licence | Reserved Font Name |
| --- | --- | --- |
| licences/inter-OFL.txt | SIL OFL 1.1 (from `LICENSE.txt`) | none declared |
| licences/geist-OFL.txt | SIL OFL 1.1 (covers Geist and Geist Mono) | none declared |
| licences/figtree-OFL.txt | SIL OFL 1.1 | none declared |
| licences/space-grotesk-OFL.txt | SIL OFL 1.1 | none declared |
| licences/jetbrains-mono-OFL.txt | SIL OFL 1.1 | none declared |

Each file is the full OFL 1.1 text. Their bodies are word-for-word the same, apart from Inter's, which spells one heading "PERMISSION AND CONDITIONS" where the others have "PERMISSION & CONDITIONS". None of the five copyright lines, and none of the fonts' copyright (name ID 0) or licence (name ID 13) records, names a Reserved Font Name, so a subset may keep the original family name. The subsets keep every Windows-platform name record below ID 256, including the copyright (ID 0), licence description (13) and licence URL (14). pyftsubset's defaults drop the duplicate Mac-platform records and the records at ID 256 and above that only named the features and styles the subset no longer has.

## Remaking the files

Run everything from this folder's parent (the folder that holds `downloads/`, `venv/` and `out/`). Needs `gh`, `unzip` and Python 3. The files here were made with Python 3.15.2, fontTools 4.69.1 and brotli 1.2.1; a second run of the commands below with those versions gave byte-identical files.

```sh
mkdir -p downloads/inter downloads/geist downloads/figtree downloads/space-grotesk downloads/jetbrains-mono out/licences

gh release download v4.1    -R rsms/inter                  -D downloads/inter          -p 'Inter-4.1.zip'
gh release download v1.10.0 -R vercel/geist-font           -D downloads/geist          -p 'geist-font-v1.10.0.zip'
gh release download v2.0.3  -R erikdkennedy/figtree        -D downloads/figtree        --archive=zip
gh release download 2.0.0   -R floriankarsten/space-grotesk -D downloads/space-grotesk -p 'SpaceGrotesk-2.0.0.zip'
gh release download v2.304  -R JetBrains/JetBrainsMono     -D downloads/jetbrains-mono -p 'JetBrainsMono-2.304.zip'

(cd downloads/inter          && unzip -q Inter-4.1.zip)
(cd downloads/geist          && unzip -q geist-font-v1.10.0.zip)
(cd downloads/figtree        && unzip -q figtree-2.0.3.zip)
(cd downloads/space-grotesk  && unzip -q SpaceGrotesk-2.0.0.zip)
(cd downloads/jetbrains-mono && unzip -q JetBrainsMono-2.304.zip)

python3 -m venv venv
venv/bin/python -I -m pip install fonttools==4.69.1 brotli==1.2.1

cp downloads/inter/LICENSE.txt                       out/licences/inter-OFL.txt
cp downloads/geist/geist-font/OFL.txt                out/licences/geist-OFL.txt
cp downloads/figtree/figtree-2.0.3/OFL.txt           out/licences/figtree-OFL.txt
cp downloads/space-grotesk/SpaceGrotesk-2.0.0/OFL.txt out/licences/space-grotesk-OFL.txt
cp downloads/jetbrains-mono/OFL.txt                  out/licences/jetbrains-mono-OFL.txt
```

Archive checksums (SHA-256) of the downloads used:

```
9883fdd4a49d4fb66bd8177ba6625ef9a64aa45899767dde3d36aa425756b11e  downloads/inter/Inter-4.1.zip
d1d0044f445342e257e83689207d38c0ebb027906b37f353d31ffb773af13232  downloads/geist/geist-font-v1.10.0.zip
bfa90c762a2d0a5d6cbeb549f21cb18c9b36047439805a0ad029314bc66a3351  downloads/figtree/figtree-2.0.3.zip
53b415577d4139248555300710bea0d268c7a5be67b93de53b716a9736cabffd  downloads/space-grotesk/SpaceGrotesk-2.0.0.zip
6f6376c6ed2960ea8a963cd7387ec9d76e3f629125bc33d1fdcd7eb7012f7bbf  downloads/jetbrains-mono/JetBrainsMono-2.304.zip
```

The Figtree v2.0.3 release has no uploaded assets, so its source comes from the release's source-code archive (`--archive=zip`, the same file as `https://github.com/erikdkennedy/figtree/archive/refs/tags/v2.0.3.zip`). GitHub builds those archives on request, so its checksum may change even when the files inside do not.

`venv/bin/python -I -m fontTools.subset` is the `pyftsubset` command run with Python's isolated mode; `venv/bin/pyftsubset` takes the same arguments. Each command below keeps the default layout features and adds `tnum`, `case`, `zero`, `ss01` and `cv11`; all other options (hinting included) are pyftsubset's defaults. Variable sources were cut from the TTFs, not from the WOFF2 files some releases also ship.

## Each file

### inter.woff2

- Source: [rsms/inter](https://github.com/rsms/inter), release `v4.1`, asset `Inter-4.1.zip`, file `InterVariable.ttf` inside the archive.
- Family name inside the file: Inter Variable (font version 4.001)
- Axes: opsz 14–32 (default 14), wght 100–900 (default 400); 9 named instances
- Size: 77.1 KB
- SHA-256: `48552607212690137b61cb7448b2f9fbc0cc411efc1669d81e47591ef7a98463`

```sh
venv/bin/python -I -m fontTools.subset 'downloads/inter/InterVariable.ttf' --output-file='out/inter.woff2' --flavor=woff2 --unicodes='U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2190-2199,U+21A9,U+2212,U+2215,U+2264-2265,U+2713,U+2717,U+FEFF,U+FFFD' --layout-features+=tnum,case,zero,ss01,cv11 --name-IDs='*'
```

### inter-italic.woff2

- Source: [rsms/inter](https://github.com/rsms/inter), release `v4.1`, asset `Inter-4.1.zip`, file `InterVariable-Italic.ttf` inside the archive.
- Family name inside the file: Inter Variable, style Italic (font version 4.001)
- Axes: opsz 14–32 (default 14), wght 100–900 (default 400); 9 named instances
- Size: 84.2 KB
- SHA-256: `6a307ba34e4d3c10f43d59a1306fd29550750b43a539448b76c6613ab25240cc`

```sh
venv/bin/python -I -m fontTools.subset 'downloads/inter/InterVariable-Italic.ttf' --output-file='out/inter-italic.woff2' --flavor=woff2 --unicodes='U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2190-2199,U+21A9,U+2212,U+2215,U+2264-2265,U+2713,U+2717,U+FEFF,U+FFFD' --layout-features+=tnum,case,zero,ss01,cv11 --name-IDs='*'
```

### geist.woff2

- Source: [vercel/geist-font](https://github.com/vercel/geist-font), release `v1.10.0`, asset `geist-font-v1.10.0.zip`, file `geist-font/Geist/variable/Geist[wght].ttf` inside the archive.
- Family name inside the file: Geist (font version 1.900)
- Axes: wght 100–900 (default 400); 9 named instances
- Size: 28.5 KB
- SHA-256: `2b769bc3b07e67bd91208e5e6d23e8d3b4b352b600c759c28912d04c8172e88d`

```sh
venv/bin/python -I -m fontTools.subset 'downloads/geist/geist-font/Geist/variable/Geist[wght].ttf' --output-file='out/geist.woff2' --flavor=woff2 --unicodes='U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2190-2199,U+21A9,U+2212,U+2215,U+2264-2265,U+2713,U+2717,U+FEFF,U+FFFD' --layout-features+=tnum,case,zero,ss01,cv11 --name-IDs='*'
```

### geist-italic.woff2

- Source: [vercel/geist-font](https://github.com/vercel/geist-font), release `v1.10.0`, asset `geist-font-v1.10.0.zip`, file `geist-font/Geist/variable/Geist-Italic[wght].ttf` inside the archive.
- Family name inside the file: Geist, style Italic (font version 1.900)
- Axes: wght 100–900 (default 400); 9 named instances
- Size: 30.1 KB
- SHA-256: `7e43813a4e110e571f5c14878a279fadaa3de2e2066847ea7310d013d4aa6554`

```sh
venv/bin/python -I -m fontTools.subset 'downloads/geist/geist-font/Geist/variable/Geist-Italic[wght].ttf' --output-file='out/geist-italic.woff2' --flavor=woff2 --unicodes='U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2190-2199,U+21A9,U+2212,U+2215,U+2264-2265,U+2713,U+2717,U+FEFF,U+FFFD' --layout-features+=tnum,case,zero,ss01,cv11 --name-IDs='*'
```

### geist-mono.woff2

- Source: [vercel/geist-font](https://github.com/vercel/geist-font), release `v1.10.0`, asset `geist-font-v1.10.0.zip`, file `geist-font/GeistMono/variable/GeistMono[wght].ttf` inside the archive.
- Family name inside the file: Geist Mono (font version 1.900)
- Axes: wght 100–900 (default 400); 9 named instances
- Size: 22.7 KB
- SHA-256: `cfdc00dd67375358703fec20825b3b9d07ba37b37ceca474235a9af736316d5b`

```sh
venv/bin/python -I -m fontTools.subset 'downloads/geist/geist-font/GeistMono/variable/GeistMono[wght].ttf' --output-file='out/geist-mono.woff2' --flavor=woff2 --unicodes='U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2190-2199,U+21A9,U+2212,U+2215,U+2264-2265,U+2713,U+2717,U+FEFF,U+FFFD' --layout-features+=tnum,case,zero,ss01,cv11 --name-IDs='*'
```

### geist-mono-italic.woff2

- Source: [vercel/geist-font](https://github.com/vercel/geist-font), release `v1.10.0`, asset `geist-font-v1.10.0.zip`, file `geist-font/GeistMono/variable/GeistMono-Italic[wght].ttf` inside the archive.
- Family name inside the file: Geist Mono, style Italic (font version 1.900)
- Axes: wght 100–900 (default 400); 9 named instances
- Size: 25.0 KB
- SHA-256: `6fc63bd4fd6a922486ed276512c64385150400b9b1699bb2631654c0c8b02fa7`

```sh
venv/bin/python -I -m fontTools.subset 'downloads/geist/geist-font/GeistMono/variable/GeistMono-Italic[wght].ttf' --output-file='out/geist-mono-italic.woff2' --flavor=woff2 --unicodes='U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2190-2199,U+21A9,U+2212,U+2215,U+2264-2265,U+2713,U+2717,U+FEFF,U+FFFD' --layout-features+=tnum,case,zero,ss01,cv11 --name-IDs='*'
```

### figtree.woff2

- Source: [erikdkennedy/figtree](https://github.com/erikdkennedy/figtree), release `v2.0.3`, asset `figtree-2.0.3.zip (source-code archive; the release has no assets)`, file `figtree-2.0.3/fonts/variable/Figtree[wght].ttf` inside the archive.
- Family name inside the file: Figtree (name ID 1 is "Figtree Light", the default instance; font version 2.001)
- Axes: wght 300–900 (default 300); 7 named instances
- Size: 19.7 KB
- SHA-256: `202d54838e1470da623c5a1415129d9381ea6b0c56735d890aee0b9519848526`

```sh
venv/bin/python -I -m fontTools.subset 'downloads/figtree/figtree-2.0.3/fonts/variable/Figtree[wght].ttf' --output-file='out/figtree.woff2' --flavor=woff2 --unicodes='U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2190-2199,U+21A9,U+2212,U+2215,U+2264-2265,U+2713,U+2717,U+FEFF,U+FFFD' --layout-features+=tnum,case,zero,ss01,cv11 --name-IDs='*'
```

### figtree-italic.woff2

- Source: [erikdkennedy/figtree](https://github.com/erikdkennedy/figtree), release `v2.0.3`, asset `figtree-2.0.3.zip (source-code archive; the release has no assets)`, file `figtree-2.0.3/fonts/variable/Figtree-Italic[wght].ttf` inside the archive.
- Family name inside the file: Figtree, style Italic (name ID 1 is "Figtree Light"; font version 2.001)
- Axes: wght 300–900 (default 300); 7 named instances
- Size: 20.4 KB
- SHA-256: `2e8c34168990f33ff5ae5c2b8b5134136214e047b90d569712a3c731135ee18b`

```sh
venv/bin/python -I -m fontTools.subset 'downloads/figtree/figtree-2.0.3/fonts/variable/Figtree-Italic[wght].ttf' --output-file='out/figtree-italic.woff2' --flavor=woff2 --unicodes='U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2190-2199,U+21A9,U+2212,U+2215,U+2264-2265,U+2713,U+2717,U+FEFF,U+FFFD' --layout-features+=tnum,case,zero,ss01,cv11 --name-IDs='*'
```

### space-grotesk.woff2

- Source: [floriankarsten/space-grotesk](https://github.com/floriankarsten/space-grotesk), release `2.0.0`, asset `SpaceGrotesk-2.0.0.zip`, file `SpaceGrotesk-2.0.0/ttf/SpaceGrotesk[wght].ttf` inside the archive.
- Family name inside the file: Space Grotesk (name ID 1 is "Space Grotesk Light", the default instance; font version 2.000)
- Axes: wght 300–700 (default 300); 4 named instances
- Size: 23.4 KB
- SHA-256: `13ee700fa8449bc6bb061dc56ceda8d4a2cdf079bb6dab4e1313b364bc41f15b`

```sh
venv/bin/python -I -m fontTools.subset 'downloads/space-grotesk/SpaceGrotesk-2.0.0/ttf/SpaceGrotesk[wght].ttf' --output-file='out/space-grotesk.woff2' --flavor=woff2 --unicodes='U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2190-2199,U+21A9,U+2212,U+2215,U+2264-2265,U+2713,U+2717,U+FEFF,U+FFFD' --layout-features+=tnum,case,zero,ss01,cv11 --name-IDs='*'
```

### jetbrains-mono.woff2

- Source: [JetBrains/JetBrainsMono](https://github.com/JetBrains/JetBrainsMono), release `v2.304`, asset `JetBrainsMono-2.304.zip`, file `fonts/variable/JetBrainsMono[wght].ttf` inside the archive.
- Family name inside the file: JetBrains Mono (font version 2.304)
- Axes: wght 100–800 (default 400); 8 named instances
- Size: 41.4 KB
- SHA-256: `0e2df254962c47e11451d11e35fc3df1ebf93dc732f65997c8bdeaababb46555`

```sh
venv/bin/python -I -m fontTools.subset 'downloads/jetbrains-mono/fonts/variable/JetBrainsMono[wght].ttf' --output-file='out/jetbrains-mono.woff2' --flavor=woff2 --unicodes='U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2190-2199,U+21A9,U+2212,U+2215,U+2264-2265,U+2713,U+2717,U+FEFF,U+FFFD' --layout-features+=tnum,case,zero,ss01,cv11 --name-IDs='*'
```

### jetbrains-mono-italic.woff2

- Source: [JetBrains/JetBrainsMono](https://github.com/JetBrains/JetBrainsMono), release `v2.304`, asset `JetBrainsMono-2.304.zip`, file `fonts/variable/JetBrainsMono-Italic[wght].ttf` inside the archive.
- Family name inside the file: JetBrains Mono, style Italic (font version 2.304)
- Axes: wght 100–800 (default 400); 8 named instances
- Size: 43.1 KB
- SHA-256: `534f861cbf2c246f3bb3b436100793ec2210a006b3f1d997209580771c0bdbfa`

```sh
venv/bin/python -I -m fontTools.subset 'downloads/jetbrains-mono/fonts/variable/JetBrainsMono-Italic[wght].ttf' --output-file='out/jetbrains-mono-italic.woff2' --flavor=woff2 --unicodes='U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2190-2199,U+21A9,U+2212,U+2215,U+2264-2265,U+2713,U+2717,U+FEFF,U+FFFD' --layout-features+=tnum,case,zero,ss01,cv11 --name-IDs='*'
```

## Checks

Each output was opened with fontTools and compared with its source:

- It opens as WOFF2, and its `fvar` axes, ranges, defaults and named instances match the source.
- It maps every listed code point that the source maps, and nothing outside the list.
- The copyright (name ID 0), licence (13) and licence URL (14) records are present, and no Windows-platform name record below ID 256 was lost.

A subset cannot add characters the source lacks. Leaving aside control and invisible format characters, these listed characters are missing from the sources, so browsers draw them from a fallback font:

- Inter: U+0329, U+2056, U+2058–205E, U+2215 (∕), U+FFFD.
- Geist and Geist Mono: U+02BB, U+0329, the spaces U+2000–200A, several punctuation marks in U+2010–205E (for example U+2010 hyphen, U+2011 non-breaking hyphen, U+2012 figure dash, U+2015, U+2034 triple prime, U+203C ‼, U+2047–2049), U+2215, U+2713 (✓), U+2717 (✗), U+FFFD.
- Figtree: U+02BB, U+02BC, U+0329, the spaces U+2000–200A, U+2010–2012, U+2030 (‰), U+2032–2033 (′ ″), more punctuation in U+2015–205E, U+2194 (↔), U+2195 (↕), U+21A9 (↩), U+2713 (✓), U+2717 (✗), U+FFFD.
- Space Grotesk: U+0329, U+2000–2006, some punctuation in U+2011–205E, U+21A9 (↩), U+2713 (✓), U+2717 (✗), U+FFFD.
- JetBrains Mono: U+02BB, U+0329, most spaces in U+2000–200A, some punctuation in U+2011–205E.

Requested layout features kept where the source has them. pyftsubset drops a feature when none of the glyphs it changes is in the subset, which happened three times:

| File | tnum | case | zero | ss01 | cv11 |
| --- | --- | --- | --- | --- | --- |
| inter | yes | yes | yes | yes | yes |
| inter-italic | yes | yes | yes | yes | not in source |
| geist, geist-italic | yes | yes | not in source | yes | not in source |
| geist-mono | not in source | dropped (only changes U+0335, U+0337, U+0338) | not in source | yes | not in source |
| geist-mono-italic | not in source | dropped (only changes U+0335, U+0337, U+0338) | not in source | not in source | not in source |
| figtree, figtree-italic | yes | yes | not in source | yes | not in source |
| space-grotesk | yes | yes | yes | yes | not in source |
| jetbrains-mono | not in source | yes | yes | yes | yes |
| jetbrains-mono-italic | not in source | yes | yes | yes | dropped (only changes Greek and Cyrillic letters) |

pyftsubset's defaults also dropped two tables: `meta` from the four Geist files (language tags only) and `DSIG` (a digital-signature table holding no signatures) from Space Grotesk. Inter's variable fonts carry no hinting; the others keep their `prep` and `gasp` tables.
