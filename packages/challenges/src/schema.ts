/**
 * Challenge data validation (ADR 0004 §3). Definitions carry only WHAT to
 * measure — never a measured value — so drift against the compiler is
 * structurally impossible.
 */
import type { ChallengeDefinition } from '@slotscope/domain';
import { z } from 'zod';

const callSchema = z.object({ fn: z.string().min(1), args: z.array(z.string()) }).strict();

const questionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('slot-of-variable'), variable: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('byte-offset-of-variable'), variable: z.string().min(1) }).strict(),
  z
    .object({
      kind: z.literal('slot-of-access'),
      callFn: z.string().min(1),
      callArgs: z.array(z.string()),
      accessIndex: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('label-of-access'),
      callFn: z.string().min(1),
      callArgs: z.array(z.string()),
      accessIndex: z.number().int().nonnegative(),
    })
    .strict(),
]);

export const challengeSchema = z
  .object({
    id: z.string().min(1).max(64),
    track: z.enum(['layout', 'derivation']),
    title: z.string().min(1).max(200),
    prompt: z.string().min(1),
    sourceUtf8: z.string().min(1),
    contractName: z.string().min(1),
    setupCalls: z.array(callSchema),
    question: questionSchema,
    hints: z.array(z.string().min(1)).max(5),
    explanation: z.string().min(1),
    check: z
      .object({
        question: z.string().min(1),
        options: z.array(z.string().min(1)).min(2).max(5),
        correctIndex: z.number().int().nonnegative(),
      })
      .strict()
      .refine((check) => check.correctIndex < check.options.length, {
        message: 'correctIndex out of range',
      }),
  })
  .strict();

export function validateChallenge(data: unknown): ChallengeDefinition {
  return challengeSchema.parse(data) as ChallengeDefinition;
}
