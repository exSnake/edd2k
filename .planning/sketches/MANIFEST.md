# Sketch Manifest

## Design Direction
EDD2k is a single-purpose Chrome extension popup: grab ed2k links from every open tab in one go, keep
them across pages, hand them to an eMule-style client. The typical session has many thread tabs open,
so the scan is window-wide rather than per-page. The popup should feel like a small, fast, trustworthy utility:
dense but readable, one obvious primary action, clear feedback after every grab, and a first-class Copy.
Visual vocabulary starts from the existing teal accent (#009788) with an alternative warm "Mule" palette
pulled from the donkey icon, plus a dark theme since popups inherit the browser's mood.

## Reference Points
- Existing popup (textarea + Grab / Clear)
- Chrome's own extension popups (uBlock Origin, Bitwarden): 320–400px wide, header + list + footer actions
- Download-manager "basket" pattern (queue with per-item remove, total size)

## Sketches

| # | Name | Design Question | Winner | Tags |
|---|------|----------------|--------|------|
| 001 | popup-layout | Raw textarea, parsed list, or scan / collected split? Round 2: tabs grouped or flat? | D — open tabs grouped by tab, on top of C | layout, popup, extension, multi-tab |
