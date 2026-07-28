/**
 * Bundled challenge content (v1.0: six challenges, Layout + Derivation).
 * Definitions name what to measure; every expected answer derives at
 * runtime (ADR 0004 §3). Golden tests in content.test.ts assert the derived
 * answers so content rot fails CI.
 */
import type { ChallengeDefinition } from '@slotscope/domain';
import { validateChallenge } from './schema.ts';

const OWNER = `0x${'aa'.repeat(20)}`;

const RAW: unknown[] = [
  // ---------------- Layout track ----------------
  {
    id: 'layout-1-packing',
    track: 'layout',
    title: 'Packed neighbours',
    prompt:
      'Three variables, but not three slots. In which slot does `c` live? Compile the source and read the storage grid.',
    sourceUtf8:
      '// SPDX-License-Identifier: MIT\npragma solidity 0.8.36;\n\ncontract Packing {\n    uint128 internal a;\n    uint64 internal b;\n    uint256 internal c;\n    uint32 internal d;\n}\n',
    contractName: 'Packing',
    setupCalls: [],
    question: { kind: 'slot-of-variable', variable: 'c' },
    hints: [
      'a (16 bytes) and b (8 bytes) fit into one 32-byte slot together.',
      'c needs a full 32-byte word, so it cannot share the slot a and b occupy.',
    ],
    explanation:
      'a and b pack into slot 0 (16 + 8 = 24 bytes used). c is 32 bytes and must start a fresh slot: slot 1. d then starts slot 2.',
    check: {
      question: 'Why did c not join a and b in slot 0?',
      options: [
        'Because c is declared third',
        'Because c needs 32 bytes and slot 0 only has 8 left',
        'Because uint256 always gets slot 1',
      ],
      correctIndex: 1,
    },
  },
  {
    id: 'layout-2-inheritance',
    track: 'layout',
    title: 'Inherited order',
    prompt:
      'Child inherits from Base. Solidity lays out Base first — and packing works ACROSS the boundary. In which slot does `d` start?',
    sourceUtf8:
      '// SPDX-License-Identifier: MIT\npragma solidity 0.8.36;\n\ncontract Base {\n    uint256 internal a;\n    uint128 internal b;\n}\n\ncontract Child is Base {\n    uint128 internal c;\n    uint256 internal d;\n}\n',
    contractName: 'Child',
    setupCalls: [],
    question: { kind: 'slot-of-variable', variable: 'd' },
    hints: [
      'Select Main.sol:Child in the Contracts picker — layout is per most-derived contract.',
      'b left 16 free bytes in slot 1. Does c fit there?',
    ],
    explanation:
      "Base's a takes slot 0, b starts slot 1. Child's c (16 bytes) packs into the 16 bytes b left free in slot 1 — packing crosses the inheritance boundary. d then needs a fresh slot: slot 2.",
    check: {
      question: 'Where do inherited variables go?',
      options: [
        'Base contracts are laid out first, and packing continues across the boundary',
        'Each contract gets its own reserved slot range',
        'The child decides the order alphabetically',
      ],
      correctIndex: 0,
    },
  },
  {
    id: 'layout-3-static-array',
    track: 'layout',
    title: 'Structs, then a small army',
    prompt:
      'Three Pair structs, then five uint64s. In which slot does `small` start? Count what each element actually occupies.',
    sourceUtf8:
      '// SPDX-License-Identifier: MIT\npragma solidity 0.8.36;\n\ncontract Army {\n    struct Pair { uint128 x; uint128 y; }\n    Pair[3] internal ps;\n    uint64[5] internal small;\n}\n',
    contractName: 'Army',
    setupCalls: [],
    question: { kind: 'slot-of-variable', variable: 'small' },
    hints: [
      'One Pair is 16 + 16 = 32 bytes — exactly one slot.',
      'Static arrays occupy consecutive slots starting at their declared slot.',
    ],
    explanation:
      'Each Pair packs x and y into one slot, so ps occupies slots 0–2. small starts at slot 3 (its five uint64s pack four-per-slot into slots 3 and 4).',
    check: {
      question: 'How many slots does uint64[5] occupy?',
      options: [
        '5 — one per element',
        '2 — four elements pack per slot',
        '1 — arrays are references',
      ],
      correctIndex: 1,
    },
  },

  // ---------------- Derivation track ----------------
  {
    id: 'deriv-1-mapping',
    track: 'derivation',
    title: 'Name that slot',
    prompt: `Deploy, then call set(${OWNER}, 7). The write lands in a keccak-derived slot. What is the semantic label of the first storage access? (Run the call in Execute and read the resolution — then open the KeccakFlow to see WHY.)`,
    sourceUtf8:
      '// SPDX-License-Identifier: MIT\npragma solidity 0.8.36;\n\ncontract Bank {\n    uint256 internal total;\n    mapping(address => uint256) internal balances;\n\n    function set(address who, uint256 amount) external {\n        balances[who] = amount;\n    }\n}\n',
    contractName: 'Bank',
    setupCalls: [],
    question: {
      kind: 'label-of-access',
      callFn: 'set(address,uint256)',
      callArgs: [OWNER, '7'],
      accessIndex: 0,
    },
    hints: [
      'The observation list under the trace names every storage access.',
      'A mapping value lives at keccak256(key ‖ declared slot of the mapping).',
    ],
    explanation:
      'balances is declared at slot 1, so balances[who] lives at keccak256(who ‖ 1). The resolver grounds the recorded hash input back to the layout, which is why the label is EXACT and not a guess.',
    check: {
      question: 'What makes the label EXACT rather than INFERRED?',
      options: [
        'The recorded keccak input bytes ground back to the declared base slot',
        'The compiler emits the label into the bytecode',
        'The slot number is small enough to be certain',
      ],
      correctIndex: 0,
    },
  },
  {
    id: 'deriv-2-array-stride',
    track: 'derivation',
    title: 'Two past the hash',
    prompt:
      'Setup pushes 10, 11, 12 into arr. Then set(2, 99) overwrites the third element. What SLOT does that write hit? (Hex or decimal — derive it: data starts at keccak256(slot of arr), elements follow by stride.)',
    sourceUtf8:
      '// SPDX-License-Identifier: MIT\npragma solidity 0.8.36;\n\ncontract List {\n    uint256[] internal arr;\n\n    function push(uint256 v) external { arr.push(v); }\n    function set(uint256 i, uint256 v) external { arr[i] = v; }\n}\n',
    contractName: 'List',
    setupCalls: [
      { fn: 'push(uint256)', args: ['10'] },
      { fn: 'push(uint256)', args: ['11'] },
      { fn: 'push(uint256)', args: ['12'] },
    ],
    question: {
      kind: 'slot-of-access',
      callFn: 'set(uint256,uint256)',
      callArgs: ['2', '99'],
      accessIndex: 1,
    },
    hints: [
      'The first access is the length read (bounds check) at slot 0 — the write comes after it.',
      'Element i of a uint256[] lives at keccak256(0x…00) + i, where the hashed word is the declared slot of arr.',
    ],
    explanation:
      'arr is declared at slot 0; its data starts at keccak256(bytes32(0)). Each uint256 element takes one slot, so arr[2] is that hash plus 2 — exactly the slot the observation list shows for the SSTORE.',
    check: {
      question: 'Why does the call read slot 0 before writing?',
      options: [
        'It warms the slot for cheaper access',
        'arr[i] bounds-checks against the length stored in the base slot',
        'Solidity always reads slot 0 first',
      ],
      correctIndex: 1,
    },
  },
  {
    id: 'deriv-3-unresolved',
    track: 'derivation',
    title: 'The slot with no name',
    prompt:
      'This contract writes through raw assembly using a 3-word keccak — a scheme solc knows nothing about. The resolver refuses to name it (UNRESOLVED, honestly). Run stash() and report the raw slot it wrote (hex).',
    sourceUtf8:
      '// SPDX-License-Identifier: MIT\npragma solidity 0.8.36;\n\ncontract Vault {\n    uint256 internal decoy;\n\n    function stash() external {\n        assembly {\n            mstore(0x00, 0xdead)\n            mstore(0x20, 0xbeef)\n            mstore(0x40, 0xf00d)\n            sstore(keccak256(0x00, 0x60), 42)\n        }\n    }\n}\n',
    contractName: 'Vault',
    setupCalls: [],
    question: {
      kind: 'slot-of-access',
      callFn: 'stash()',
      callArgs: [],
      accessIndex: 0,
    },
    hints: [
      'The observation list still shows the raw slot and value for unresolved accesses.',
      'UNRESOLVED is a statement of fact, not a failure: no solc layout scheme grounds a 3-word hash.',
    ],
    explanation:
      'The write goes to keccak256(0xdead ‖ 0xbeef ‖ 0xf00d) — a custom scheme (like ERC-7201 namespaces) the storage layout cannot name. SlotScope shows the measured slot and value rather than inventing a label; you resolved it by reading the Layer-1 facts yourself.',
    check: {
      question: 'Why is this access UNRESOLVED instead of INFERRED?',
      options: [
        'The trace was too short to analyze',
        'A keccak was recorded but its input grounds to no solc layout scheme — that is definitive',
        'Assembly disables the tracer',
      ],
      correctIndex: 1,
    },
  },
];

export const CHALLENGES: readonly ChallengeDefinition[] = RAW.map(validateChallenge);
