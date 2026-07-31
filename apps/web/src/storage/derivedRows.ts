import type { SemanticResolution, TraceObservations } from '@slotscope/domain';

export interface DerivedChild {
  /** Decimal slot, for value lookup and keying. */
  readonly slot: string;
  /** The derivation, e.g. `keccak(0xaa…, 5)` or `keccak(6)+2`. */
  readonly rail: string;
  /** Resolved name when semantics grounded it, else the short slot hex. */
  readonly title: string;
  readonly valueDisplay: string | null;
  readonly status: 'exact' | 'inferred' | 'unresolved';
  /** First step that touched this slot: the ordering key. */
  readonly firstStep: number;
  /** Only ever read in this run, never written. */
  readonly readOnly: boolean;
}

export interface DerivedChildren {
  /** Declared base slot (decimal) → its derived entries, first-touch order. */
  readonly byParentSlot: ReadonlyMap<string, DerivedChild[]>;
  /** Touched slots that are neither declared nor traceable to a head. */
  readonly orphans: readonly DerivedChild[];
}

const EMPTY: DerivedChildren = { byParentSlot: new Map(), orphans: [] };

/** How far past a hash we will look for an array element or data word. */
const MAX_DELTA = 4096n;

function shortHex(hex: string): string {
  const trimmed = hex.replace(/^0+(?=.)/, '');
  return trimmed.length <= 10 ? `0x${trimmed}` : `0x${trimmed.slice(0, 6)}…`;
}

interface Chain {
  /** Declared slot the chain ultimately rests on. */
  readonly baseSlot: bigint;
  /** The derivation, written the way the EVM computes it. */
  readonly rail: string;
}

interface HashFact {
  readonly hash: bigint;
  readonly input: string;
}

/**
 * Reconstruct how the EVM reached a slot, from recorded hashes alone.
 *
 * A mapping preimage is `key ‖ base` (64 bytes), so both halves are exact. An
 * array element or long-string word sits at `keccak(base) + delta`. A nested hop
 * hashes `key ‖ innerHash`, where the tail is itself a recorded hash — so the
 * tail is followed until it is a plain slot. Nothing here parses a label.
 */
function reconstruct(
  slot: bigint,
  inputByHash: ReadonlyMap<string, string>,
  hashes: readonly HashFact[],
  depth = 0,
): Chain | null {
  if (depth > 8) return null;

  const exact = inputByHash.get(slot.toString());
  if (exact !== undefined) return chainOf(exact, inputByHash, hashes, depth);

  for (const { hash, input } of hashes) {
    if (slot <= hash) continue;
    const delta = slot - hash;
    if (delta > MAX_DELTA) continue;
    const inner = chainOf(input, inputByHash, hashes, depth);
    if (inner === null) continue;
    return { baseSlot: inner.baseSlot, rail: `${inner.rail}+${delta}` };
  }
  return null;
}

function chainOf(
  inputHex: string,
  inputByHash: ReadonlyMap<string, string>,
  hashes: readonly HashFact[],
  depth: number,
): Chain | null {
  // 32 bytes: keccak(baseSlot) — an array or bytes/string data region.
  if (inputHex.length === 64) {
    const base = BigInt(`0x${inputHex}`);
    return { baseSlot: base, rail: `keccak(${base})` };
  }
  // 64 bytes: keccak(key ‖ base), where base may itself be a hash (nested hop).
  if (inputHex.length === 128) {
    const key = inputHex.slice(0, 64);
    const tail = BigInt(`0x${inputHex.slice(64)}`);
    const nested = reconstruct(tail, inputByHash, hashes, depth + 1);
    if (nested !== null) {
      return { baseSlot: nested.baseSlot, rail: `keccak(${shortHex(key)}, ${nested.rail})` };
    }
    return { baseSlot: tail, rail: `keccak(${shortHex(key)}, ${tail})` };
  }
  return null;
}

interface SlotFacts {
  firstStep: number;
  readOnly: boolean;
  title: string | null;
  status: DerivedChild['status'];
  valueDisplay: string | null;
}

/**
 * Every keccak-derived slot the run touched, attached to the declared slot it
 * descends from.
 *
 * The child set spans the whole run rather than stopping at the cursor: roving
 * focus is index-based, so a row appearing mid-scrub would move focus under the
 * reader. The cursor changes values, never row positions.
 *
 * `declaredSlots` separates the two kinds of unreconstructable slot: one the
 * compiler declared (already a grid row, not a child) from one the run reached by
 * means we cannot show, which becomes an honest orphan rather than a silent drop.
 */
export function buildDerivedChildren(
  observations: TraceObservations | null,
  resolutions: readonly SemanticResolution[],
  declaredSlots: ReadonlySet<string>,
): DerivedChildren {
  if (observations === null || observations.storage.length === 0) return EMPTY;

  const inputByHash = new Map<string, string>();
  const hashes: HashFact[] = [];
  for (const observation of observations.keccak) {
    const hash = BigInt(`0x${observation.hashHex}`);
    inputByHash.set(hash.toString(), observation.inputHex);
    hashes.push({ hash, input: observation.inputHex });
  }

  const byStep = new Map<number, SemanticResolution>();
  for (const resolution of resolutions) byStep.set(resolution.stepIndex, resolution);

  // One pass: per-slot facts in first-touch order.
  const facts = new Map<string, SlotFacts>();
  const order: string[] = [];
  for (const access of observations.storage) {
    if (access.kind === 'tload' || access.kind === 'tstore') continue;
    const slot = BigInt(`0x${access.slotHex}`).toString();
    let entry = facts.get(slot);
    if (entry === undefined) {
      entry = {
        firstStep: access.stepIndex,
        readOnly: true,
        title: null,
        status: 'unresolved',
        valueDisplay: null,
      };
      facts.set(slot, entry);
      order.push(slot);
    }
    if (access.kind === 'sstore') entry.readOnly = false;
    const resolution = byStep.get(access.stepIndex);
    if (resolution !== undefined) {
      if (resolution.label !== null) entry.title = resolution.label;
      entry.status = resolution.status;
      const decoded = resolution.decodedValues[0]?.display;
      if (decoded !== undefined) entry.valueDisplay = decoded;
    }
  }

  const byParentSlot = new Map<string, DerivedChild[]>();
  const orphans: DerivedChild[] = [];
  for (const slot of order) {
    if (declaredSlots.has(slot)) continue;
    const entry = facts.get(slot)!;
    const chain = hashes.length === 0 ? null : reconstruct(BigInt(slot), inputByHash, hashes);
    const child: DerivedChild = {
      slot,
      rail: chain?.rail ?? 'underivable',
      title: entry.title ?? shortHex(BigInt(slot).toString(16)),
      valueDisplay: entry.valueDisplay,
      status: entry.status,
      firstStep: entry.firstStep,
      readOnly: entry.readOnly,
    };
    if (chain === null) {
      orphans.push(child);
      continue;
    }
    const parent = chain.baseSlot.toString();
    const bucket = byParentSlot.get(parent);
    if (bucket === undefined) byParentSlot.set(parent, [child]);
    else bucket.push(child);
  }
  return { byParentSlot, orphans };
}
