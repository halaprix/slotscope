<p align="center">
  <img src="apps/web/public/favicon.svg" width="72" alt="SlotScope lens" />
</p>

<h1 align="center">SlotScope</h1>

<p align="center"><strong>EVM-1 · storage &amp; bytecode probe</strong><br/>
A precision instrument for Solidity: compile one contract entirely in your
browser and inspect the exact truth of it — deployed bytecode related to
source in both directions, and the storage layout as byte-accurate 32-byte
slots.</p>

<p align="center"><a href="https://slotscope-theta.vercel.app"><strong>▶ Live instrument</strong></a></p>

![SlotScope — the instrument](.playwright-screens/ds7-big.png)

## What it does

- **Compile locally, exactly.** One bundled solc
  (`0.8.36+commit.8a079791.Emscripten.clang`, cancun, optimizer off, via-IR
  off) runs in a web worker. No backend, no network requests, works offline
  after load. A version mismatch is a fatal error, never a fallback.
- **Source ↔ assembly, honestly.** Hover, keyboard-focus, or pin either side
  to see the exact compiler source range on the other — the complete set of
  instructions sharing a range, never a fake one-to-one mapping. Rows without
  a user source range say so.
- **Storage as a memory map.** One row per slot, 32 byte cells under a
  31 → 0 ruler (byte 0 is the LSB, rightmost), cross-inheritance packing with
  declaring-contract attribution from AST ids, packed structs, static arrays,
  hatched padding, and honest "expansion unavailable" spans for anything the
  compiler output can't confidently expand.
- **Run it locally.** Deploy into an in-browser EVM (EthereumJS, Cancun) and
  call it through ABI forms, then scrub the trace: stack, memory, calldata,
  storage overlays, step in/over/out, and the exact instruction plus source
  range at every step.
- **Storage accesses get honest names.** `allowance[0xaa…][0xbb…]`, `mp[9].b`,
  `arr[2]` — resolved only when every hop is grounded in recorded keccak
  bytes and layout facts, with an auditable derivation chain (KeccakFlow),
  byte-level write diffs, string-form migration badges, and cold/warm Cancun
  cost facts. Anything ungrounded says `unresolved`, never a guess.
- **Share as a URL.** The whole state — source, locked environment,
  selection, one pin — travels in the `#s=` fragment (schema v1, bounded and
  tamper-rejecting). The recipient recompiles locally; nothing is hosted.
- **Keyboard-first, motion-optional.** Every interaction works without a
  mouse; every animation collapses to 0 ms under reduced motion with
  identical final state; axe-clean in both modes.

## Quickstart

```bash
corepack prepare pnpm@11.17.0 --activate   # Node 24.18.0 (engine-strict)
pnpm install --frozen-lockfile
pnpm --filter @slotscope/web dev            # http://localhost:5173
```

Full command reference and the rules that block merges: [CONTRIBUTING.md](CONTRIBUTING.md).

## Why trust what it shows

Compiler output is the only truth: no Solidity reparsing for facts, no
heuristics, no inference. Ground truth for the public fixture is reviewed
byte-by-byte and independently cross-checked with Foundry's `forge inspect`;
goldens change only through an explicit, diff-printing command. Every release
gate — correctness fixtures, worker lifecycle, keyboard/reduced-motion/axe,
zero-network, and a hard 2,000 ms p95 compile budget — runs blocking in CI
with zero retries. Evidence lives in [docs/releases](docs/releases/).

## Architecture

Static React/Vite workspace, seven exact-pinned packages:

| Package             | Role                                                                  |
| ------------------- | --------------------------------------------------------------------- |
| `packages/domain`   | Locked environment, immutable models, UTF-8↔UTF-16 index              |
| `packages/compiler` | Worker (exact solc), instruction + source-map decoding, `normalize()` |
| `packages/layout`   | solc storageLayout → exact bigint slot/cell model                     |
| `packages/session`  | Share-URL schema v1, bounded codec                                    |
| `packages/ui`       | Instrument design tokens, focus + motion contract                     |
| `packages/fixtures` | Public fixture corpus, goldens, Forge cross-check                     |
| `apps/web`          | Composition: editor, assembly, storage grid, sharing                  |

Details: [docs/architecture.md](docs/architecture.md) ·
ADRs: [docs/adr](docs/adr/) ·
honest cut-line: [docs/limitations-v0.1.md](docs/limitations-v0.1.md) ·
design system: [docs/design/instrument-identity-v0.15.md](docs/design/instrument-identity-v0.15.md)

## Roadmap

v0.1 Compile Spine ✔ → v0.15 Instrument Identity ✔ → v0.2 Stepper ✔ →
v0.5 Semantics ✔ → v1.0 Launch ✔ (KPI test pending — see docs/releases/v1.0.md).
History: [CHANGELOG.md](CHANGELOG.md).
