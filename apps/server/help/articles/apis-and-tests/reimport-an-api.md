---
id: reimport-an-api
title: Re-import an API and review its changes
summary: Fetch a new version of a definition and see what was added, changed, removed or broken before you apply it.
collection: apis-and-tests
type: how-to
order: 4
keywords: [re-import, reimport, update api, changes, breaking changes, diff, new version]
related: [import-an-api, apis]
---
When the service changes, re-import its definition. Nothing changes until you apply it.

## Compare a new version

1. Open the API and choose **Re-import**.
2. Give the new version from its URL, a file or pasted text.
3. Runvey compares it with what's imported and opens the **Changes** tab.

## Read the changes

Changes are grouped as **Breaking**, **Non-breaking** and **Info**, such as a new endpoint, a removed endpoint or a changed parameter. Some long lists are shortened; the counts are always complete.

## Apply or keep your edits

- If you edited endpoints in Runvey, tick **Keep my edits** to keep your version of them; otherwise they take the definition's version.
- **Apply changes** updates the API.
- **Compare again** runs the comparison once more, for example after the definition was fixed.

Tests aren't changed by a re-import. Run the tests that use a changed endpoint to see whether they still pass.
