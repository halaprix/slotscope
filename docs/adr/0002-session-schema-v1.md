# ADR 0002 — URL session schema v1

**Status:** accepted (v0.1)
**Date:** 2026-07-28

## Decision

Shareable state travels in the URL fragment as `#s=<payload>` where the
payload is: canonical JSON (recursively sorted keys) → raw deflate (`fflate`)
→ base64url. Schema version `1` is embedded in the payload and validated with
a strict Zod schema (`packages/session`).

## What is included

- `project.sources`: exactly one `Main.sol` source (more or fewer is
  rejected).
- `environment`: the locked v0.1 environment spelled out as literals — solc
  `0.8.36+commit.8a079791.Emscripten.clang`, `cancun`, optimizer off, via-IR
  off. A tampered environment fails validation; it is never silently coerced.
- `calls: []` — the roadmap-required seam for future execution schemas; must
  be empty in v1.
- `uiState`: the selected contract (fully qualified name) and at most one
  pinned source/assembly relation (`contract` + `instructionIndex`).

## What is deliberately excluded

Focus, hover, theme, panel geometry, and the reduced-motion preference are
local/ephemeral. A shared URL never overrides the recipient's accessibility
preferences.

## Failure behavior

Decoding is bounded: encoded length is capped before allocation, inflate
output is capped at 256 KiB, and every failure (base64, inflate, JSON, size,
unknown version, schema) is a typed `SessionDecodeError`. The app shows a
recoverable message and falls back to the bundled fixture; an unknown future
version says so explicitly ("only version 1 exists"). Restoration applies the
selected contract and pin only if their IDs still resolve after the local
recompile.

## Privacy

The payload contains only what the user chose to share: source text, the
locked environment, and the two UI selections above. There are no secrets,
no identifiers, no analytics fields, and no network interaction — the
fragment never leaves the browser except in the URL the user copies.

## Evidence

- Canonical vector: `packages/session/expected/session-v1-vector.json`
  (session + exact encoded string + SHA-256; encoded length ~1.2k characters
  for the public fixture — reported, with no 2,000-character claim in v0.1).
- Property tests: Unicode round-trip, corruption, bombs, tampering
  (`packages/session/src/codec.test.ts`).
- Browser round-trip in a clean context: `apps/web/e2e/sharing.spec.ts`.
