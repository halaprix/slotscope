# SlotScope Instrument Identity — design spec (phase v0.15)

**Status:** approved (owner greenlight, 2026-07-28)
**Source:** Claude design companion output (`.resources/design/SlotScope Identity.dc.html`)
merged with the Amber Phosphor direction; gates unchanged from v0.1.

## Thesis

SlotScope is a measurement instrument, not a dashboard. The identity reads as
**a lit trace on a dead instrument**: chassis and controls stay graphite;
only measured values are allowed to glow amber.

## The one rule (the aesthetic risk)

**Amber is forbidden on any control.** Buttons, headers, chrome: graphite.
Amber appears only on data the compiler produced — PUSH immediates, relation
highlights, the status dot, the brand trace line.

## Tokens

### Color (dark-only, `color-scheme: dark`; contrast on `pane` #1E1C19)

| Token       | Hex                             | Role                                   | Contrast          |
| ----------- | ------------------------------- | -------------------------------------- | ----------------- |
| `chassis`   | `#1B1917`                       | page ground                            | —                 |
| `pane`      | `#1E1C19`                       | panels                                 | —                 |
| `rail-bg`   | `#1C1A18`                       | address rails, ruler header            | —                 |
| `ink`       | `#E6E0D6`                       | data text                              | 13.9:1            |
| `label`     | `#B7AE9F`                       | UI labels                              | 8.2:1             |
| `dim`       | `#8B8274`                       | rail numbers, captions                 | 4.99:1 (measured) |
| `faint`     | `#5E564B`                       | inactive rail digits (large/mono only) | decorative        |
| `amber`     | `#F0A93C`                       | phosphor: measured values only         | 9.1:1             |
| `pin`       | `#8ECFD2`                       | pinned state, nothing else             | 10.4:1            |
| `focus`     | `#9D8CFF`                       | 3px keyboard focus ring (third hue)    | 6.8:1             |
| `error`     | `#EB6A5E` / `warning` `#E3C793` | diagnostics                            | AA on pane        |
| line/border | `#2B2723`–`#35302A`             | hairlines                              | —                 |

Inheritance owners (rotating, always paired with a 3-letter text chip):
rose `#EB93A6` / green `#A8C47C` / blue `#93A9E6`, borders `#7A4D58` /
`#5D6F45` / `#4F5C85`, fills at ~7% alpha. Color never carries meaning alone.

### Type (self-hosted only — no CDN, offline gate intact)

- **Spline Sans Mono** (`@fontsource/spline-sans-mono@5.3.0`): ALL data —
  source, PCs, hex, slot numbers, chips, eyebrows. Tabular numerals on rails.
- **Archivo** (`@fontsource/archivo@5.3.0`): UI labels and prose, tight,
  sentence case.
- Eyebrows/labels: 9–10px, letter-spacing 0.12–0.22em, uppercase.

### Motion

- `--dur-latch: 130ms` (panel reveal), `--dur-step: 40ms` (pane stagger).
- The single orchestrated moment: on accepted result, the three panes
  "latch in" (source → assembly → storage), like a scope trigger.
- Reduced motion: both tokens collapse to 0ms; all state has persistent
  border/text equivalents. Forced-colors: chips/panes get CanvasText borders.

## Layout

Instrument header + three-pane grid (source / deployed bytecode / storage):

```
┌ HEADER: [lens glyph+trace] SLOTSCOPE / EVM-1 · STORAGE & BYTECODE PROBE
│         COMPILER · TARGET · BYTECODE · SOLVE TIME columns │ status chip │ Compile (graphite)
├──────────────┬───────────────────┬───────────────────────────────────────┐
│ Source       │ Deployed bytecode │ Storage layout                        │
│ rail│spine│  │ rail(PC)│op arg│→L│ MSB ◄ [31 … ruler, ticks every 8 … 0] │
│              │                   │ rail(slot+PIN)│ field cells │ hatched │
└──────────────┴───────────────────┴───────────────────────────────────────┘
```

**Signature — "everything has an address":** one rail treatment (right-
aligned tabular mono on `rail-bg` with a hairline) for line numbers, PCs,
and slot numbers. The storage grid's byte ruler (31 → 0, major tick every 8,
`MSB ◄` label, byte 0 highlighted) replaces the text-only direction legend;
a short caption below the grid keeps the sentence for screen readers.

## Components

- **Header metadata**: real locked values only — `solc 0.8.36+commit.8a079791`,
  `cancun · optimizer off`, deployed byte size of the selected artifact, and
  solve time from the existing performance marks (accepted → painted).
- **Status chip**: `READY` / `COMPILING` / `LATCHED` (result on screen) /
  `CANCELLING` / `FAILED`; amber dot only when latched/ready.
- **Editor**: address rail + **owner spine** — a 3px per-line strip colored
  by the declaring contract (from AST contract spans; only while the doc
  matches the compiled source). Diagnostics keep lint markers.
- **Assembly**: PC rail, op in ink, immediate in amber (measured value),
  `→ bytes a–b` dim on the right; unmapped rows say `no source range`.
  Hover = amber tint + border; pin = cyan tint + border + `◈ pinned` text.
- **Storage grid**: field cells show `name` (ink) + `CHIP · type · N B`
  (owner hue); free bytes render hatched with `free` / `N B padding`;
  slot rail hosts a per-slot PIN button (cyan when pinned; pinned row gets a
  faint cyan wash). Roving focus, details region, and collapsed spans keep
  their v0.1 behavior.
- **Share/diagnostics/controls**: graphite panels, same layout language.

## Explicitly kept from v0.1 (gates)

AA contrast, 3px visible focus (now violet), axe-clean in both motion
modes, reduced-motion equivalence, 200% zoom with only the grid scrolling,
forced-colors survivable, zero network requests (fonts bundled), all
correctness/benchmark gates. e2e assertions that check computed values
(duration, focus width, legend text) are updated deliberately with this spec.

## Out of scope

Light theme, landing page, logo/brand assets beyond the header glyph,
any v0.2 execution UI.

### Deviation: presentation-only syntax highlighting (DS8)

The v0.1 plan called for a plain-text editor. The design phase (owner
approved) added lexical Solidity highlighting via
`@replit/codemirror-lang-solidity@6.0.2` — a lezer grammar used purely for
token colors in the instrument palette. It is never a source of facts:
diagnostics, ranges, identities, and layout still come exclusively from solc
output and the AST. Comment text on the active-line band holds a measured
4.75:1.
