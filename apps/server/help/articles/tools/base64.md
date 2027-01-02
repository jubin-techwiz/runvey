---
id: base64
title: Base64 Encoder / Decoder
summary: Encode or decode Base64 text and files, including URL-safe Base64 and data URIs.
collection: tools
type: reference
order: 4
keywords: [base64, decode base64, encode base64, data uri, url safe, pem, mime, binary, image]
related: [tools]
---
Encode text or a file as Base64, or decode Base64 back. It runs in your browser: nothing is sent or saved.

## Decode Base64

Choose decode and paste the Base64. Line breaks are ignored, and a `data:` URI works too. Text shows as text. Binary data shows as bytes, and PNG, JPEG, GIF and WebP images show as a picture. Download the result as a file.

## Encode text or a file

Choose encode and type text, or **Or encode a file** (up to 20 MB). Options:

- **Alphabet**: **Standard** (`+` and `/`) or **URL-safe** (`-` and `_`), used in URLs and JWTs.
- **Line wrap**: **No wrap**, **64 characters (PEM)** or **76 characters (MIME)**.
- **Padding**: keep or drop the trailing `=`.

**Swap** moves the result to the input, to go the other way.

## What isn't possible

- Files larger than 20 MB.
- Other encodings such as Base32 or hex input.
