# VERANTH Brand Assets (Logo Usage Guide)


> Built with Muse (written by Muse).
> [Project README](../README.md) · [Brand page (open in a browser)](logo-preview.html) ·
> [FAQ](../docs/FAQ.md) · [繁體中文](README.zh-TW.md)

Status: **Open source (Apache-2.0).** These files are licensed under
Apache-2.0 like the rest of the project, with one trademark limit: the
license does not grant permission to use the VERANTH name or logo to imply
endorsement or official status (see [../NOTICE](../NOTICE)). Forks and
derivative products should use their own name and logo.

Attribution: VERANTH was written by **Muse** (Built with Muse).

## What the logo is

The chosen mark is **A, "A person inside the network"**: the V stands for
verification, the three solid dots are the account network, and the hollow dot
with a shoulder arc in the middle is a real person. It says what VERANTH does
in one image — telling real people apart from within a crowd of accounts.
Black-and-white, understated and minimal: no shields, no padlocks, no color.

## File list (which one to use)

| File | Purpose | Background |
|---|---|---|
| [logo.svg](logo.svg) | Primary version: mark + VERANTH + English subtitle | Black (built in) |
| [logo-on-light.svg](logo-on-light.svg) | Light version: documents, print, light pages | White (built in) |
| [logo-transparent.svg](logo-transparent.svg) | White text on transparent: for dark backgrounds or photos | Transparent |
| [logo-mono-white.svg](logo-mono-white.svg) | Solid white: stamps, single-color print, dark backgrounds | Transparent |
| [logo-mono-black.svg](logo-mono-black.svg) | Solid black: stamps, single-color print, light backgrounds | Transparent |
| [logo-mark.svg](logo-mark.svg) | Mark only (white): avatars, small icons, brand bars | Transparent |
| [logo-mark-black.svg](logo-mark-black.svg) | Mark only (black): avatars and small icons on white | Transparent |
| [favicon.svg](favicon.svg) | Browser tab icon (with built-in black rounded background) | Black (built in) |
| [og-image.svg](og-image.svg) | Social share image, 1200×630 (black background + one line + attribution) | Black (built in) |
| [showcase.svg](showcase.svg) | Product showcase illustration, 1200×675 (**illustration, not a screenshot**) | Black (built in) |
| [showcase.zh-TW.svg](showcase.zh-TW.svg) | Traditional Chinese version of the showcase illustration | Black (built in) |
| [logo-preview.html](logo-preview.html) | Brand page: sizes, background comparison, rules; offline single file | — |
| `bot-avatar.png` (generated) | Discord bot avatar / app icon, 1024×1024 PNG. Discord rejects SVG uploads, so run `node scripts/make-bot-avatar.mjs` to generate it from logo-mark.svg, then upload it in the Developer Portal (see bot/SETUP.md Step 1). Built with Muse | Black (built in) |

If you can't tell the transparent and mono versions apart: the transparent
version (logo-transparent) has a gray subtitle and is the primary version with
the background removed; the mono versions use a single color throughout, for
print, stamps, and anywhere only one color is allowed.

Deployment note on the social share image: most platforms' share previews
(Open Graph) only accept PNG/JPG, not SVG. When deploying a site that uses
it, convert `og-image.svg` to a 1200×630 PNG and point `og:image` at the
PNG — don't point it at the SVG and pretend it will display.

An honest note on the showcase image: `showcase.svg` is an **illustration**
drawn from the example run's numbers, not a product screenshot, and it is
labeled as such in the image itself. When quoting it, don't remove the
"Illustration, not a screenshot · Synthetic data" note, and don't let anyone
mistake it for a real community screen.

## Spacing (clear space)

Leave at least the width of "the diameter of the hollow dot in the mark" of
empty space on all sides of the logo; don't put text, buttons, or other icons
inside that area. In plain terms: give the logo a small pocket of breathing
room — don't push it against an edge or crowd it with other elements. The
primary file already includes this padding, so you can use the whole image
as-is; when laying it out yourself, keep roughly the same proportion.

## Minimum sizes (below this, don't use it)

| Use | Minimum width | Why |
|---|---:|---|
| Mark + VERANTH + subtitle (primary) | 160px | The small subtitle text turns to mush below this |
| Mark + VERANTH (no subtitle) | 110px | The letter spacing needs to stay visible |
| Mark only | 20px | Any smaller and it's just a blob of lines |
| Favicon | 16px | Lines are already thickened for small sizes |

Below the minimum size, use just the mark, or just the word "VERANTH" — don't
shrink the full logo until it's unreadable.

## Colors (black, white, and gray only)

| Color | Used for |
|---|---|
| `#0a0a0a` | Background black, mono black |
| `#f4f4f4` | Primary text white, light-version background, mono white |
| `#a8a8a8` | Secondary text (still clear on dark backgrounds) |
| `#262626` | Card borders, divider lines |

Don't add blue or any other color, no gradients, no glow. VERANTH's quality
comes from whitespace and contrast, not color.

## What not to do

- ✕ Don't stretch or squash it (keep the aspect ratio as-is).
- ✕ Don't change the colors, add gradients, shadows, or an outer glow.
- ✕ Don't change the letter spacing, swap the typeface, or drop the subtitle and enlarge the main word.
- ✕ Don't place it on busy photos or low-contrast backgrounds (white text on a light background = invisible).
- ✕ Don't use directions B and C, which were not adopted (kept only as a record; see the brand page).
- ✕ Don't use the logo to imply "official certification / official endorsement."
- ✕ Don't crop the mark's nodes or fill in the hollow dot (the "person" would disappear).

## Download and use

These are all SVG vector files: browsers, slides, and documents can open them
directly, and they stay sharp when enlarged. Reference them inside the project
with relative paths — for example, the README's first screen references the
showcase illustration via the relative path `assets/showcase.svg`.
When you need a PNG, export at 2× the target size with any SVG converter and
scale down; the edges come out cleanest that way. This project doesn't ship
pre-made PNGs, to avoid one more file going stale.
