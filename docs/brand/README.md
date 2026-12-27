# Runvey brand

## Decision

| | |
|---|---|
| Palette | **Tide**: deep teal on cool slate |
| Chosen by | the owner, 2026-12-27 |
| Rejected | Pulse (raspberry on warm neutral) |
| Why Tide | Calm and precise, which suits a tool people trust with test results. Teal stays clear of the red, amber and green that Runvey uses for run status, so the brand colour never reads as a pass or a fail. |

The values live only in [`apps/web/src/theme/tokens.css`](../../apps/web/src/theme/tokens.css) ([ADR-0002](../adr/0002-theme-tokens.md)). This page describes them. If the two ever disagree, the CSS is right.

## Palette

Contrast ratios are WCAG 2.2, measured against the pair shown. AA needs 4.5:1 for text and 3:1 for UI parts. `apps/web/src/theme/contrast.test.ts` fails the build if a text pair drops below AA.

| Role | Light | Dark | Used for | Contrast (light / dark) |
|---|---|---|---|---|
| `background` | `#ffffff` | `#0c1215` | Page | n/a |
| `surface` | `#f6f8f9` | `#11191d` | Sidebar, cards | n/a |
| `surface-raised` | `#ffffff` | `#172126` | Dialogs, menus, panels | n/a |
| `surface-hover` | `#edf1f3` | `#1e2a30` | Hover and selected rows | n/a |
| `border` | `#c3cbd1` | `#34444c` | Dividers, card edges (decorative) | 1.6 / 1.9 on background |
| `text` | `#0f1a1f` | `#e8eef0` | Body text, headings | 17.7 / 16.1 |
| `text-muted` | `#53616b` | `#9db0b8` | Secondary text, icons | 6.4 / 8.4 |
| `accent` | `#0b6e78` | `#4fd1d9` | Primary buttons, active nav, links, the logo tile | 6.0 / 10.3 |
| `accent-foreground` | `#ffffff` | `#062a2e` | Text and icons on `accent` | 6.0 / 8.3 |
| `focus` | `#0b6e78` | `#4fd1d9` | Focus ring | 6.0 / 10.3 |
| `success` | `#2b7a3b` | `#5cc98a` | Passed | 5.3 / 9.1 with its foreground |
| `warning` | `#9c5200` | `#f2b35b` | Flaky, skipped, needs attention | 5.8 / 10.2 |
| `danger` | `#c22b32` | `#ff8a8f` | Failed, destructive actions | 5.7 / 8.3 |
| `info` | `#2f5fa8` | `#8ab4f8` | Running, neutral notices | 6.3 / 9.0 |
| `overlay` | `#0f1a1f` at 50% | `#000000` at 65% | Behind dialogs and drawers | n/a |

Rules:

- **Status is never colour alone.** Always pair a status colour with an icon and a word: "Passed", "Failed", "Flaky".
- **`border` is decorative.** It is too light (under 3:1) to be the only edge of something people must find. Form fields, checkboxes and toggles use `text-muted` for their edge.
- **One accent per view.** Use `accent` for the single primary action and for the current location. Everything else is neutral.
- No gradients, glows or "AI sparkle" effects. The AI assistant uses the same accent as everything else.
- The Foundry App Studio colours (cobalt and graphite) never appear in Runvey.

## Logo

The mark is a route through checkpoints: a path that leaves a start point, turns once and reaches a goal. It is a test run, drawn as one line.

| File | Use |
|---|---|
| [`apps/web/public/logo.svg`](../../apps/web/public/logo.svg) | Mark and wordmark, for light backgrounds |
| [`apps/web/public/logo-dark.svg`](../../apps/web/public/logo-dark.svg) | Mark and wordmark, for dark backgrounds |
| [`apps/web/public/logo-mark.svg`](../../apps/web/public/logo-mark.svg) | Mark only: avatars, app icons, small spaces |
| [`apps/web/public/favicon.svg`](../../apps/web/public/favicon.svg) | Browser tab. Follows the browser's light or dark scheme. |

The wordmark is "runvey" in lower case, set in Inter at weight 650 with -0.02em letter spacing. In the logo files it is converted to outlines, so it looks the same without the font installed. In running text the product name is always "Runvey", with a capital R.

Inside the app, `apps/web/src/app-shell/Logo.tsx` draws the same mark from the colour tokens, so it follows the theme.

### Clear space

Leave empty space around the logo equal to at least **half the mark's height** on every side: 12px around a 24px mark. Nothing else (text, edges, other logos) goes inside that space.

### Minimum sizes

| Version | Smallest |
|---|---|
| Mark and wordmark | 20px tall (the mark at 20px) |
| Mark only | 16px |

Below 16px, the checkpoints merge into the line. Use the favicon file there, which is built for that size.

### Don't

- Recolour the mark outside the palette, or put the light-background file on a dark background.
- Stretch, rotate, outline or add shadows to it.
- Rebuild the wordmark in another typeface, or capitalise it.
- Put the mark on a busy photo or a mid-tone background where the tile edge disappears.

## Endorsement

"From Foundry App Studio" appears only in the README footer and in Settings → About. It is never part of the logo or the app shell.
