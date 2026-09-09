---
sketch: 001
name: popup-layout
question: "How should the popup present collected ed2k links, and how does it scan when many tabs are open?"
winner: "D"
direction: "C"
tags: [layout, popup, extension, multi-tab]
---

# Sketch 001: Popup Layout

## Design Question
The current popup is a single textarea with two buttons. Three things are missing that the sketch must
answer visually: how the user copies links (the core action), how they know what a grab actually did
(new vs. already collected vs. nothing found), and whether links should be shown as raw text or parsed
into file name + size.

Round 2 adds the real usage pattern: the extension is mostly used with many thread tabs open at once,
so "grab" must mean "scan every tab in the window", not "scan the current tab".

## How to View
open .planning/sketches/001-popup-layout/index.html

Use the toolbar (bottom right) to switch theme (teal / mule / midnight), popup width (320 / 380 / 480)
and state (empty, page has links, page has no links, unsupported chrome:// page, many links collected).

## Round 1 — presentation model
- **A: Textarea, polished** — same mental model as today, fixed width and type, Copy button, live counter, status line after each grab.
- **B: Parsed list** — each link becomes a row (decoded file name, size, hash prefix) with checkbox and remove; copy applies to the selection.
- **C: This page / Collected** ★ chosen direction — segmented control between what the scan found and the cross-page basket grouped by source; secondary actions in a ⋯ menu.

## Round 2 — multi-tab scan (refines C)
- **D: Open tabs, grouped** ★ winner — one collapsible group per tab with title, host, count, total size and a per-tab "Add all". Tabs without links fold into a single line. ⟳ rescans, ⋯ menu adds "Close tabs after adding".
- **E: Open tabs, flat** — one flat list of every link found across tabs; each row carries a source-tab chip; a summary line and a filter box on top. Optimized for "add everything, then prune".

## What to Look For
- D vs E: when you have 8 threads open, do you think in tabs (D) or in files (E)?
- Is "Close tabs after adding" the right place for tab cleanup, or should it be a per-group action?
- Is the "N tabs skipped (chrome://)" banner enough feedback, or should skipped tabs be listed?
- Try width 320: D's group header carries four columns and is the first thing to break.
- Switch to the Mule theme: does the warm palette from the icon fit better than the current teal?
