# Design System

BLUF: tokens live in `app/static/css/tokens.css`; components consume tokens only. This file documents the system for future changes.

## Direction

A local laboratory instrument, not a marketing site. Dark-first warm near-black surfaces with a film-grain overlay, one strong mono voice for labels/IDs/timestamps, and a slim audio player as the signature component. Light theme inverts to an off-white paper feel.

## Tokens (excerpt; tokens.css is authoritative)

Color, dark theme (default):
- bg `#161818`, surface `#1d1f1f`, surface-2 `#242726`, surface-3 `#2c2f2e`
- border `rgba(163,170,168,.14)`, text `#f2f2f0`, text-2 `#a8aca9`, text-3 `#7d827f`
- accent (light slate) `#9fb4bd`, accent-strong `#c2d2d9`
- semantic: ok `#7fb08e`, warn `#d9a94e`, err `#d4705f` (each with a 10-12% tinted bg)
- decorative waveform yellow `#fbf004` (accents only, dark theme)

Light theme: bg `#f9f9f9`, surface `#ffffff`, text `#2a2a2a`, accent slate `#3c464d`.

Typography:
- UI/body: Inter 400-700 (self-hosted, latin + cyrillic subsets)
- Mono: JetBrains Mono (labels, IDs, badges, timestamps; `font-feature-settings: "tnum"` for tabular numbers)
- Scale: 0.8125 / 0.9375 / 1.0625 / 1.375 / 1.75 rem; body line-height 1.55

Spacing: 4px base scale (4/8/12/16/24/32/48/64). Radius: 6/10/14. Shadows: two restrained levels.

Motion: 150ms / 250ms, `cubic-bezier(.16,1,.3,1)`, transform+opacity only, full `prefers-reduced-motion` collapse.

## Components

- Buttons: primary = solid ink (near-black in light, near-white in dark); secondary = outline; ghost = icon/action; danger = red outline. Press feedback `scale(.97)`, disabled opacity .5. All 44px min height.
- Focus: double ring (2px surface + 2px accent) on `:focus-visible` - never removed.
- Player (signature): circular play button + 5px progress bar that expands to 10px on hover/seek (`scaleY(2)`), thumb appears on hover, tabular `m:ss` times, ARIA slider with arrow-key seek.
- Cards: 10px radius, 1px border, shadow-1; related content grouped by common region, no card nesting.
- Forms: visible labels, helper hints, inline errors on blur (`aria-invalid` + `aria-describedby`), focus moves to first invalid field on submit.
- Tables: sticky header, hover rows, mono numerals; mobile scrolls inside its own container.
- Feedback: toasts (auto-close ok, manual-close errors, `aria-live`), skeletons, empty states with a next action, indeterminate progress for queued jobs, styled in-page destructive confirm (no native `confirm()`), Undo toast for reversible actions (segment include/exclude).
- Badges: status colors always paired with a dot (no color-only meaning).
- Tooltips: top layer, hover/focus/tap, Esc closes, pointer can enter them.

## Themes and i18n

- `data-theme` on `<html>`; default follows `prefers-color-scheme`, user override persists in `localStorage` (`vcl.theme`).
- Locales: `static/locales/{en,ru}.json`, language persisted in `localStorage` (`vcl.locale`), UI strings never hardcoded. Both font stacks include Cyrillic subsets.

## Accessibility and security floors

- 4.5:1 body contrast (checked in both themes), 3:1 for UI/borders, 44px targets, skip link, one h1 per page, dialogs trap focus + Esc + focus return, keyboard-operable player and menus.
- CSP without inline scripts/styles; icons self-hosted SVG sprite; no third-party requests at runtime (fonts included).
- All rendering uses `textContent`/DOM builders; no `innerHTML` with user data.

## App icons

Waveform mark on rounded square: `favicon.svg` (with dark variant), `apple-touch-icon.png` (180), `icon-192.png`, `icon-512.png` (maskable). Generated locally; see SBOM.md.
