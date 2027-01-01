# mem icon assets: handover

"mem" is a to-do app; the name is short for "memory". The icon is three identical white ticks in a row, joined by two pale teal arches so that together they form a lowercase m. The design is final: use these files and do not redraw it.

## Install

### iOS and macOS (Xcode)
1. Copy `apple/Assets.xcassets/AppIcon.appiconset` into the app's asset catalog, replacing any existing `AppIcon`.
2. Set the target's App Icon build setting (`ASSETCATALOG_COMPILER_APPICON_NAME`) to `AppIcon`.
3. Build for each platform and check the icon.

The set holds iOS default, dark and tinted at 1024px, and every macOS size.

### macOS without Xcode (Electron, Tauri and similar)
Use `apple/mem.icns`. To rebuild it on a Mac: `iconutil -c icns apple/mem.iconset`.

### Liquid Glass icon (optional, needs a person at a Mac)
No `.icon` file is included, because it has to be made in Apple's Icon Composer:
1. Set the background to solid `#3F8A84`.
2. Import `apple/icon-composer/1-arches.svg`, then `2-ticks.svg` in front. If an SVG imports badly, use the PNG of the same name.
3. Set the dark colours from the table below, and check the mono version.
4. Save as `AppIcon.icon`, add it to the Xcode project, and remove the old `AppIcon.appiconset` if the names clash.

### Web
1. Copy everything in `web/` except `head.html` to the site root (usually `public/`).
2. Paste the contents of `web/head.html` into the page `<head>`.
3. Merge `site.webmanifest` into an existing manifest if there is one. Adjust the paths if the app is not served from `/`.

`favicon-16.png` and `favicon-32.png` are spares for tools that ask for PNG favicons.

## Colours

| Part | Default | Dark | Tinted | 32px and below |
|---|---|---|---|---|
| Background | `#3F8A84` | `#10282A` | `#000000` | `#3F8A84` |
| Ticks | `#FFFFFF` | `#7CCBC3` | `#FFFFFF` | `#FFFFFF` |
| Arches | `#A9D3CE` | `#3B7F79` | `#8B9192` | `#D6EBE8` |

## Rules
- `source/*.svg` are the originals. To change anything, edit those and re-export the PNGs.
- At 32px and below, use `source/icon-small.svg`: it has thicker strokes and lighter arches so that the m holds together.
- iOS, Apple touch and maskable icons are full squares with no transparency. Do not round their corners; the system does it.
- macOS icons already include rounded corners, a margin and, above 32px, a shadow. Do not add more.
- Keep the ticks in front of the arches.

## Checks when done
- [ ] iOS: default, dark and tinted icons on the Home Screen
- [ ] macOS: Dock and Finder list view
- [ ] Web: browser tab, iOS "Add to Home Screen", and an Android install
- [ ] No 404s for the icon files or the manifest
