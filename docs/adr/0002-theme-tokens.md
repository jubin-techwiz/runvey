# ADR-0002: Colours live only in theme tokens

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-12-27 |

## Context
A tool that people stare at all day has to be readable in light and dark rooms, and has to keep its look consistent as dozens of screens are added. Colours scattered through components drift, break dark mode and fail contrast checks without anyone noticing.

## Decision
- Every colour is a CSS variable in `apps/web/src/theme/tokens.css`, defined for `:root` (light) and `:root[data-theme="dark"]`. The variables are design roles: background, surface, surface-raised, surface-hover, border, text, text-muted, accent and accent-foreground, focus, overlay, and success, warning, danger and info, each with a foreground.
- `apps/web/src/styles.css` maps the roles to Tailwind utilities. shadcn/ui's expected names (`primary`, `muted`, `popover`, `ring`, …) map onto the same roles. Tailwind's `accent` utility is the subtle hover surface, as shadcn/ui expects; the brand accent is the `primary` utility.
- Components never contain colour literals. A test fails if any file under `apps/web/src` other than `tokens.css` contains a hex, `rgb()`, `hsl()` or `oklch()` colour.
- A contrast test reads `tokens.css` and fails the build if text, muted text, the accent pair, the status pairs, the focus ring or borders fall below WCAG 2.2 AA (AAA for body text).
- Users choose light, dark or system. An inline script in `index.html` applies the stored choice before first paint. Its hash is allowed by the server's Content-Security-Policy, and a server test fails when the two drift.
- There is one brand theme. Stitch's choice of two colour themes is not carried over.

## Alternatives considered
- **Per-component colours with a dark-mode variant class.** Rejected: dark mode then depends on every author remembering it.
- **Several selectable brand themes.** Rejected: more settings without helping anyone do the task.

## Consequences
- Changing the palette is one file, checked automatically for contrast.
- New components must use the token utilities; the colour-literal test enforces it.
