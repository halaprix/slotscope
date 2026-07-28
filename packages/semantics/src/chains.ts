import type {
  KeccakObservation,
  ReasoningNode,
  ResolvedValue,
  SemanticResolution,
  StorageAccessObservation,
  TraceObservations,
} from '@slotscope/domain';
import { displayTypedValue, sliceWord, type StaticLayoutIndex } from './resolve.ts';
import { decodeStringChunk } from './strings.ts';
import { trimHexZeros } from '@slotscope/domain';

/** Struct-member span allowed after a hash (slots). Cut-line: one level. */
const MAX_MEMBER_DELTA = 1024n;
/** Element-index span allowed after an array data hash. */
const MAX_ARRAY_DELTA = 1n << 32n;

function shortHex(wordHex: string): string {
  const trimmed = trimHexZeros(wordHex);
  return trimmed.length > 18 ? `0x${trimmed.slice(0, 16)}…` : `0x${trimmed}`;
}

interface ReferenceVariable {
  readonly name: string;
  readonly typeId: string;
  readonly encoding: 'mapping' | 'dynamic_array' | 'bytes';
}

/** Base slots of reference-typed variables (mapping/array/bytes heads). */
export function referenceVariablesBySlot(
  index: StaticLayoutIndex,
): ReadonlyMap<string, ReferenceVariable> {
  const bySlot = new Map<string, ReferenceVariable>();
  if (index.types === null) return bySlot;
  for (const [name, { slot, typeId }] of index.variableBaseSlots) {
    const encoding = index.types[typeId]?.encoding;
    if (encoding === 'mapping' || encoding === 'dynamic_array' || encoding === 'bytes') {
      bySlot.set(slot.toString(), { name, typeId, encoding });
    }
  }
  return bySlot;
}

interface Grounded {
  readonly label: string;
  /** Type id stored at the derived base (mapping value / array element). */
  readonly valueTypeId: string;
  readonly kind: 'mapping-value' | 'array-data' | 'bytes-data';
  readonly reasoning: ReasoningNode[];
  readonly baseVariable: string;
}

/**
 * Ground one recorded keccak in layout facts, recursing through nested
 * mapping hops when the parent word is itself a recorded hash. Every hop is
 * a Layer-1 fact; returns null when anything cannot be grounded.
 */
function groundHash(
  hash: KeccakObservation,
  index: StaticLayoutIndex,
  byHash: ReadonlyMap<string, KeccakObservation>,
  refs: ReadonlyMap<string, ReferenceVariable>,
  depth: number,
): Grounded | null {
  const types = index.types;
  if (types === null || depth > 8) return null;

  if (hash.inputHex.length === 128) {
    // Mapping access: input = key word ‖ parent word.
    const keyWord = hash.inputHex.slice(0, 64);
    const parentWord = hash.inputHex.slice(64, 128);

    const describeKey = (keyTypeId: string | undefined): { display: string; label: string } => {
      const keyLabel = (keyTypeId !== undefined ? types[keyTypeId]?.label : undefined) ?? 'uint256';
      // Fixed-width bytes keys are LEFT-aligned in the hashed key word;
      // slice to the declared width before display.
      const bytesMatch = /^bytes(\d+)$/.exec(keyLabel);
      const keySlice =
        bytesMatch !== null ? keyWord.slice(0, parseInt(bytesMatch[1]!, 10) * 2) : keyWord;
      return { display: displayTypedValue(keyLabel, keySlice), label: keyLabel };
    };

    const staticRef = refs.get(BigInt(`0x${parentWord}`).toString());
    if (staticRef !== undefined && staticRef.encoding === 'mapping') {
      const type = types[staticRef.typeId];
      const key = describeKey(type?.key);
      return {
        label: `${staticRef.name}[${key.display}]`,
        valueTypeId: type?.value ?? '',
        kind: 'mapping-value',
        baseVariable: staticRef.name,
        reasoning: [
          {
            fact: `keccak(key ‖ base) recorded at step ${hash.stepIndex}`,
            depth,
            stepIndex: hash.stepIndex,
          },
          {
            fact: `base ${shortHex(parentWord)} is the declared slot of mapping ${staticRef.name}`,
            depth: depth + 1,
          },
          { fact: `key = ${key.display} (${key.label})`, depth: depth + 1 },
        ],
      };
    }

    const parentHash = byHash.get(parentWord);
    if (parentHash !== undefined) {
      const parent = groundHash(parentHash, index, byHash, refs, depth + 1);
      if (parent === null || parent.kind !== 'mapping-value') return null;
      const valueType = types[parent.valueTypeId];
      if (valueType?.encoding !== 'mapping') return null;
      const key = describeKey(valueType.key);
      return {
        label: `${parent.label}[${key.display}]`,
        valueTypeId: valueType.value ?? '',
        kind: 'mapping-value',
        baseVariable: parent.baseVariable,
        reasoning: [
          {
            fact: `keccak(key ‖ parent) recorded at step ${hash.stepIndex}`,
            depth,
            stepIndex: hash.stepIndex,
          },
          {
            fact: `parent ${shortHex(parentWord)} is itself a recorded hash — nested mapping hop`,
            depth: depth + 1,
          },
          { fact: `key = ${key.display} (${key.label})`, depth: depth + 1 },
          ...parent.reasoning.map((node) => ({ ...node, depth: node.depth + 2 })),
        ],
      };
    }
    return null;
  }

  if (hash.inputHex.length === 64) {
    // Array/bytes data start: input = the base slot word.
    const staticRef = refs.get(BigInt(`0x${hash.inputHex}`).toString());
    if (staticRef === undefined || staticRef.encoding === 'mapping') return null;
    const type = types[staticRef.typeId];
    return {
      label: staticRef.name,
      valueTypeId: type?.base ?? '',
      kind: staticRef.encoding === 'bytes' ? 'bytes-data' : 'array-data',
      baseVariable: staticRef.name,
      reasoning: [
        {
          fact: `keccak(base slot) recorded at step ${hash.stepIndex} — ${staticRef.name}'s data region starts here`,
          depth,
          stepIndex: hash.stepIndex,
        },
        {
          fact: `base ${shortHex(hash.inputHex)} is the declared slot of ${staticRef.name}`,
          depth: depth + 1,
        },
      ],
    };
  }
  return null;
}

function typeLabelOf(index: StaticLayoutIndex, typeId: string): string {
  return index.types?.[typeId]?.label ?? typeId;
}

function typeBytesOf(index: StaticLayoutIndex, typeId: string): bigint {
  const raw = index.types?.[typeId]?.numberOfBytes;
  return raw !== undefined && /^\d+$/.test(raw) ? BigInt(raw) : 32n;
}

/**
 * Resolve a slot through the recorded keccak chain: mapping values, nested
 * mappings, struct members inside mapping values, and dynamic-array elements
 * with stride arithmetic. Exact only — anything ungrounded returns null.
 */
export function resolveDerivedSlot(
  access: StorageAccessObservation,
  index: StaticLayoutIndex,
  observations: TraceObservations,
): SemanticResolution | null {
  if (index.types === null) return null;
  const refs = referenceVariablesBySlot(index);
  if (refs.size === 0) return null;
  const byHash = new Map(observations.keccak.map((k) => [k.hashHex, k]));
  const slot = BigInt(`0x${access.slotHex}`);

  let best: { grounded: Grounded; delta: bigint } | null = null;
  for (const hash of observations.keccak) {
    const delta = slot - BigInt(`0x${hash.hashHex}`);
    if (delta < 0n || delta >= MAX_ARRAY_DELTA) continue;
    if (best !== null && delta >= best.delta) continue;
    const grounded = groundHash(hash, index, byHash, refs, 1);
    if (grounded === null) continue;
    if (grounded.kind === 'mapping-value' && delta >= MAX_MEMBER_DELTA) continue;
    best = { grounded, delta };
  }
  if (best === null) return null;
  const { grounded, delta } = best;

  let label = grounded.label;
  let finalTypeId = grounded.valueTypeId;
  let byteOffset = 0;
  let byteLength = 32;
  const reasoning: ReasoningNode[] = [
    {
      fact:
        delta === 0n
          ? `slot ${shortHex(access.slotHex)} equals the recorded hash`
          : `slot ${shortHex(access.slotHex)} = recorded hash + ${delta}`,
      depth: 0,
    },
    ...grounded.reasoning,
  ];
  const decodedValues: ResolvedValue[] = [];

  if (grounded.kind === 'mapping-value') {
    if (delta > 0n) {
      const member = index.types[finalTypeId]?.members?.find((m) => BigInt(m.slot) === delta);
      if (member === undefined) return null;
      label = `${label}.${member.label}`;
      byteOffset = member.offset;
      finalTypeId = member.type;
      byteLength = Number(typeBytesOf(index, finalTypeId));
      reasoning.push({
        fact: `offset +${delta} is struct member ${member.label} (${typeLabelOf(index, finalTypeId)})`,
        depth: 1,
      });
    }
  } else if (grounded.kind === 'array-data') {
    const elemBytes = typeBytesOf(index, finalTypeId);
    if (elemBytes >= 32n) {
      const slotsPerElement = (elemBytes + 31n) / 32n;
      const elementIndex = delta / slotsPerElement;
      const remainder = delta % slotsPerElement;
      label = `${label}[${elementIndex}]`;
      reasoning.push({
        fact: `element stride ${slotsPerElement} slot(s) → index ${elementIndex}`,
        depth: 1,
      });
      if (remainder > 0n) {
        const member = index.types[finalTypeId]?.members?.find((m) => BigInt(m.slot) === remainder);
        if (member === undefined) return null;
        label = `${label}.${member.label}`;
        byteOffset = member.offset;
        finalTypeId = member.type;
        byteLength = Number(typeBytesOf(index, finalTypeId));
        reasoning.push({ fact: `offset +${remainder} is member ${member.label}`, depth: 2 });
      }
    } else {
      const perSlot = 32n / elemBytes;
      const first = delta * perSlot;
      const last = first + perSlot - 1n;
      label = `${label}[${first}..${last}]`;
      reasoning.push({
        fact: `${perSlot} elements pack per slot → indexes ${first}..${last}`,
        depth: 1,
      });
      if (access.valueHex !== null) {
        for (let j = 0n; j < perSlot; j += 1n) {
          decodedValues.push({
            path: `${grounded.label}[${first + j}]`,
            typeLabel: typeLabelOf(index, finalTypeId),
            display: displayTypedValue(
              typeLabelOf(index, finalTypeId),
              sliceWord(access.valueHex, Number(j * elemBytes), Number(elemBytes)),
            ),
          });
        }
      }
    }
  } else {
    // bytes-data: named data region of a string/bytes variable.
    const isString =
      index.types[
        index.variableBaseSlots.get(grounded.baseVariable)?.typeId ?? ''
      ]?.label?.startsWith('string');
    label = `${label} (data slot ${delta})`;
    reasoning.push({ fact: `offset +${delta} is data word ${delta} of the value`, depth: 1 });
    if (access.valueHex !== null) {
      decodedValues.push({
        path: label,
        typeLabel: isString === true ? 'string chunk (lossy word preview)' : 'bytes chunk',
        display:
          isString === true
            ? JSON.stringify(decodeStringChunk(access.valueHex))
            : `0x${access.valueHex}`,
      });
    }
    finalTypeId = '';
  }

  if (decodedValues.length === 0 && access.valueHex !== null && finalTypeId !== '') {
    decodedValues.push({
      path: label,
      typeLabel: typeLabelOf(index, finalTypeId),
      display: displayTypedValue(
        typeLabelOf(index, finalTypeId),
        sliceWord(access.valueHex, byteOffset, byteLength),
      ),
    });
  }

  return {
    accessId: `step-${access.stepIndex}`,
    stepIndex: access.stepIndex,
    kind: access.kind,
    status: 'exact',
    label,
    decodedValues,
    reasoning,
    baseVariable: grounded.baseVariable,
    accessCostNote: null,
    migration: null,
  };
}

/** Dynamic-array/bytes base slots hold the length: name them directly. */
export function resolveReferenceBaseSlot(
  access: StorageAccessObservation,
  index: StaticLayoutIndex,
): SemanticResolution | null {
  const refs = referenceVariablesBySlot(index);
  const ref = refs.get(BigInt(`0x${access.slotHex}`).toString());
  if (ref === undefined || ref.encoding === 'mapping') return null;
  const isArray = ref.encoding === 'dynamic_array';
  const label = isArray ? `${ref.name}.length` : ref.name;
  return {
    accessId: `step-${access.stepIndex}`,
    stepIndex: access.stepIndex,
    kind: access.kind,
    status: 'exact',
    label,
    decodedValues:
      access.valueHex !== null && isArray
        ? [
            {
              path: label,
              typeLabel: 'uint256',
              display: displayTypedValue('uint256', access.valueHex),
            },
          ]
        : [],
    reasoning: [
      {
        fact: `slot ${shortHex(access.slotHex)} is the declared base slot of ${ref.name}${
          isArray ? ' — it holds the array length' : ''
        }`,
        depth: 0,
      },
    ],
    baseVariable: ref.name,
    accessCostNote: null,
    migration: null,
  };
}

/**
 * Shadow-stack-only suggestion: never exact, honestly labeled inferred.
 * If a RECORDED keccak already covers this slot but grounding failed, the
 * scheme is definitively not a solc layout — that is unresolved, not
 * inferred (roadmap: custom assembly schemes show raw slot/value).
 */
export function resolveInferred(
  access: StorageAccessObservation,
  observations: TraceObservations,
): SemanticResolution | null {
  const slot = BigInt(`0x${access.slotHex}`);
  for (const hash of observations.keccak) {
    const delta = slot - BigInt(`0x${hash.hashHex}`);
    if (delta >= 0n && delta < MAX_MEMBER_DELTA) return null;
  }
  const expr = access.slotExpr;
  const hashShaped =
    expr.kind === 'keccak' ||
    (expr.kind === 'add' && (expr.a.kind === 'keccak' || expr.b.kind === 'keccak'));
  if (!hashShaped) return null;
  return {
    accessId: `step-${access.stepIndex}`,
    stepIndex: access.stepIndex,
    kind: access.kind,
    status: 'inferred',
    label: null,
    decodedValues: [],
    reasoning: [
      {
        fact: 'the shadow stack shows a hash-derived slot, but no recorded keccak grounds it',
        depth: 0,
      },
    ],
    baseVariable: null,
    accessCostNote: null,
    migration: null,
  };
}
