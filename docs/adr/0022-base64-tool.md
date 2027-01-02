# ADR-0022: Base64 runs on bytes in the browser, with no dependency and nothing injected into the page

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2027-01-02 |

## Context
Testers decode tokens, payloads and files daily. `btoa` and `atob` work on Latin-1 strings, so they break on UTF-8 text and binary data, and pasting decoded content into the page can inject markup.

## Decision
- **A `Uint8Array` codec written for Runvey**, no dependency: standard and URL-safe alphabets, padding on or off, line wrap at 64 (PEM) or 76 (MIME), line breaks ignored and `data:` URIs accepted when decoding. Invalid input names the character and its position.
- **Text or file**, up to 20 MB, entirely in the browser.
- **Output by kind:** valid UTF-8 as text; anything else as binary with a hex preview and Download. PNG, JPEG, GIF and WebP (recognised by their magic bytes) are previewed from a `blob:` URL in an `<img>`, never as HTML.
- **Swap** moves the output to the input to go the other way. Nothing is stored.

## Alternatives considered
- **`btoa`/`atob` with UTF-8 shims.** Still string-based, and wrong for binary.
- **A library.** Adds a dependency for about a hundred lines of well-tested code.

## Consequences
- Files larger than 20 MB are refused with the size named.
- SVG isn't previewed as an image: it can carry scripts, and a `blob:` preview of it isn't worth that risk.
