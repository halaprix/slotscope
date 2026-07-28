/**
 * Bundled challenge content. Definitions name what to measure; every
 * expected answer derives at runtime (ADR 0004 §3). Golden tests in
 * content.test.ts assert the derived answers so content rot fails CI.
 */
import type { ChallengeDefinition } from '@slotscope/domain';
import { validateChallenge } from './schema.ts';

const RAW: unknown[] = [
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
];

export const CHALLENGES: readonly ChallengeDefinition[] = RAW.map(validateChallenge);
