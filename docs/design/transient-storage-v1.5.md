# SlotScope Transient Storage — design spec (phase v1.5)

**Status:** approved (owner greenlight, 2026-07-30)
**Beads:** `slotscope-syp` (+ `.1`, `.2`, `.3`)
**Gates:** unchanged. Identity law from `docs/design/instrument-identity-v0.15.md`
applies verbatim.

## What solc actually gives us

Probed directly against the locked solc 0.8.36, because the whole design depends
on it:

1. **`transientStorageLayout` exists** and has the same shape as `storageLayout`
   (`storage[]` + `types{}`). `decodeStorageLayout` and `buildRows` therefore work
   on it verbatim. It is simply not in our `outputSelection` today.
2. **Transient has its own slot space, starting at 0.** In the probe, the
   persistent `persistent` is slot 0 _and_ the transient `lock` is slot 0. The two
   spaces must never share a grid: the numbers collide, and keeping them apart is
   itself the lesson.
3. **Packing is identical.** Two `uint128 transient` variables shared slot 2 at
   offsets 0 and 16.
4. **Value types only.** `mapping`, structs and static arrays are rejected with
   `UnimplementedFeatureError: Transient data location is only supported for value
types`.

Point 4 is the reason this phase is small: the transient grid needs none of the
machinery v1.2 and v1.4 added. No reserved reference rows, no keccak-derived
children, no elided ranges — every transient row is a plain value row. If solc ever
widens the feature, the same decoder already handles it and the rows appear.

## Thesis

**Transient storage is a second address space, not a second copy of the first.** It
gets its own tab and its own grid, never a merged view, because slot 0 means two
different things depending on which space you are in.

**Its values exist only inside a transaction.** Unlike persistent storage, they are
discarded when the transaction ends. So the tab never claims a "current" value: it
shows what was _observed_ during the run, says plainly that it no longer exists, and
lets the trace cursor walk through it.

## Owner decisions

- **The tab exists whenever the contract declares transient variables** — that is,
  whenever `transientStorageLayout.storage` is non-empty. Before any run it shows
  the declared slots with no values and one line explaining that transient storage
  is empty outside a transaction. Its absence therefore means "this contract
  declares none", which is a fact rather than a UI accident.
- **After the call ends the observed values stay on screen, labeled as discarded.**
  The label carries the truth; blanking the grid would be strictly accurate and
  useless for study, and would make the scrubber the only way to see anything.

## Architecture

### 1. `packages/compiler` — ask for the layout

Add `transientStorageLayout` to `outputSelection` in `standard-json.ts`, and carry
it through `normalize.ts` onto the artifact:

```ts
readonly transientStorageLayout: RawStorageLayout | null;
```

Same type as `storageLayout`, `null` when solc omits it. This is the only compiler
change; nothing about persistent output moves.

### 2. `packages/semantics` — name transient accesses

`docs/limitations-v1.0.md` records that transient accesses never resolve. That was
correct while the persistent layout was the only index available — resolving them
against it would have named the wrong variable. With the transient layout in hand
they can finally be named, and without this the tab could label nothing.

`resolveAccesses` takes an optional second layout and routes by access kind:

```ts
export function resolveAccesses(
  observations: TraceObservations,
  layout: RawStorageLayout | null,
  options?: ResolveOptions & { transientLayout?: RawStorageLayout | null },
): SemanticResolution[];
```

`tload`/`tstore` resolve against the transient index, `sload`/`sstore` against the
persistent one. Neither index is ever consulted for the other kind — a transient
slot 0 must never be named with a persistent slot 0 variable.

Keccak grounding is not extended: transient reference types do not exist, so there
are no derived transient slots to ground. A transient access either hits a declared
slot exactly or stays honestly unresolved.

### 3. `apps/web` — the tab

`ProbeMode` gains `'transient'` alongside `'storage'` and `'trace'`. The mode button
is present only when the artifact declares transient variables, so the control
itself is compiler truth.

The pane reuses `StorageGrid` unchanged, passed the transient layout and a transient
runtime view. `buildRuntimeView` already folds observations into `slot → word`; it
gains a kind filter so the transient view reads `tload`/`tstore` and the persistent
view keeps reading `sload`/`sstore`. That is a one-parameter change to a pure module
that already has a test suite.

Two pieces of copy carry the honesty, and both are permanent text rather than
styling:

- before any run: `transient storage is empty outside a transaction`;
- after the run ends: `observed during the transaction · discarded when it ended`.

## Testing

| Level | Where                                      | Covers                                                                                                                                                            |
| ----- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| unit  | `packages/compiler`                        | the artifact carries `transientStorageLayout`; `null` when absent                                                                                                 |
| unit  | `packages/semantics`                       | `tstore` resolves against the transient layout; a transient slot 0 is never named with the persistent slot-0 variable                                             |
| unit  | `apps/web/src/storage/runtimeView.test.ts` | the kind filter selects transient vs persistent accesses                                                                                                          |
| e2e   | `apps/web/e2e/transient.spec.ts`           | a contract with transient vars shows the tab before running; values appear after a call and carry the discarded label; a contract with none has no tab; axe clean |

No fixture golden changes: transient behavior is exercised by inline e2e contracts
and by real compiled contracts in the semantics suite, exactly as the reference-type
work was.

## Out of scope

- Merging the two address spaces into one view, under any affordance.
- Transient reference types (Solidity does not have them).
- Any change to keccak grounding, the collapse policy, or `buildRows`.
