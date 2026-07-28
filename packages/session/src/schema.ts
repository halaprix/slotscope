import { z } from 'zod';

export const SESSION_SCHEMA_VERSION = 1;
export const SESSION_SCHEMA_VERSION_V2 = 2;

/** Hard practical budget for share URLs (roadmap E2). */
export const URL_BUDGET_CHARS = 2_000;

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

const callSchema = z
  .object({
    /** Canonical function signature, e.g. `set(uint256)`. */
    fn: z.string().min(1).max(512),
    args: z.array(z.string().max(1024)).max(64),
  })
  .strict();

/**
 * Session schema v2 (ADR 0004): v1 plus the three seams v1 reserved —
 * honest optimizer/viaIR settings, the deterministic call sequence, and the
 * trace cursor. The solc version stays a literal: a payload claiming any
 * other compiler fails validation instead of being coerced.
 */
export const sessionV2Schema = z
  .object({
    version: z.literal(SESSION_SCHEMA_VERSION_V2),
    project: z
      .object({
        sources: z.array(sourceSchema).length(1),
      })
      .strict(),
    environment: z
      .object({
        solcLongVersion: z.literal('0.8.36+commit.8a079791.Emscripten.clang'),
        evmVersion: z.literal('cancun'),
        optimizer: z
          .object({
            enabled: z.boolean(),
            runs: z.number().int().min(1).max(10_000_000),
          })
          .strict(),
        viaIR: z.boolean(),
      })
      .strict(),
    calls: z.array(callSchema).max(128),
    uiState: z
      .object({
        selectedContract: z.string().min(1).max(512).nullable(),
        pin: pinSchema.nullable(),
        cursor: z.number().int().nonnegative().nullable(),
      })
      .strict(),
  })
  .strict();

export type SessionV2 = z.infer<typeof sessionV2Schema>;

/** A valid v1 payload upgrades losslessly: defaults, no calls, no cursor. */
export function upgradeSessionV1(session: SessionV1): SessionV2 {
  return {
    version: SESSION_SCHEMA_VERSION_V2,
    project: session.project,
    environment: {
      solcLongVersion: session.environment.solcLongVersion,
      evmVersion: session.environment.evmVersion,
      optimizer: { enabled: false, runs: 200 },
      viaIR: false,
    },
    calls: [],
    uiState: { ...session.uiState, cursor: null },
  };
}

export function buildSession(input: {
  sourceUtf8: string;
  selectedContract: string | null;
  pin: { contract: string; instructionIndex: number } | null;
  settings?: { optimizerEnabled: boolean; optimizerRuns: number; viaIR: boolean };
  calls?: { fn: string; args: string[] }[];
  cursor?: number | null;
}): SessionV2 {
  const settings = input.settings ?? { optimizerEnabled: false, optimizerRuns: 200, viaIR: false };
  return {
    version: SESSION_SCHEMA_VERSION_V2,
    project: { sources: [{ path: 'Main.sol', content: input.sourceUtf8 }] },
    environment: {
      solcLongVersion: '0.8.36+commit.8a079791.Emscripten.clang',
      evmVersion: 'cancun',
      optimizer: { enabled: settings.optimizerEnabled, runs: settings.optimizerRuns },
      viaIR: settings.viaIR,
    },
    calls: input.calls ?? [],
    uiState: {
      selectedContract: input.selectedContract,
      pin: input.pin,
      cursor: input.cursor ?? null,
    },
  };
}
