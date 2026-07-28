import { z } from 'zod';

export const SESSION_SCHEMA_VERSION = 1;

/** Maximum source size accepted from an untrusted URL payload. */
export const MAX_SOURCE_CHARS = 200_000;

const sourceSchema = z
  .object({
    path: z.literal('Main.sol'),
    content: z.string().max(MAX_SOURCE_CHARS),
  })
  .strict();

const pinSchema = z
  .object({
    contract: z.string().min(1).max(512),
    instructionIndex: z.number().int().nonnegative(),
  })
  .strict();

/**
 * Session schema v1 (ADR 0002). The environment is spelled out as literals:
 * a tampered environment fails validation instead of being silently coerced.
 * `calls` is the roadmap-required seam and must be empty in v1. Motion,
 * theme, focus, and panel geometry are deliberately absent — a URL never
 * overrides the recipient's accessibility preferences.
 */
export const sessionV1Schema = z
  .object({
    version: z.literal(SESSION_SCHEMA_VERSION),
    project: z
      .object({
        sources: z.array(sourceSchema).length(1),
      })
      .strict(),
    environment: z
      .object({
        solcLongVersion: z.literal('0.8.36+commit.8a079791.Emscripten.clang'),
        evmVersion: z.literal('cancun'),
        optimizer: z.object({ enabled: z.literal(false) }).strict(),
        viaIR: z.literal(false),
      })
      .strict(),
    calls: z.array(z.never()).length(0),
    uiState: z
      .object({
        selectedContract: z.string().min(1).max(512).nullable(),
        pin: pinSchema.nullable(),
      })
      .strict(),
  })
  .strict();

export type SessionV1 = z.infer<typeof sessionV1Schema>;

export function buildSession(input: {
  sourceUtf8: string;
  selectedContract: string | null;
  pin: { contract: string; instructionIndex: number } | null;
}): SessionV1 {
  return {
    version: SESSION_SCHEMA_VERSION,
    project: { sources: [{ path: 'Main.sol', content: input.sourceUtf8 }] },
    environment: {
      solcLongVersion: '0.8.36+commit.8a079791.Emscripten.clang',
      evmVersion: 'cancun',
      optimizer: { enabled: false },
      viaIR: false,
    },
    calls: [],
    uiState: { selectedContract: input.selectedContract, pin: input.pin },
  };
}
