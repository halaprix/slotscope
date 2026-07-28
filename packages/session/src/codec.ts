import { canonicalJson } from '@slotscope/domain';
import { Inflate, deflateSync } from 'fflate';
import { sessionV1Schema, sessionV2Schema, upgradeSessionV1, type SessionV2 } from './schema.ts';

/** Decoded payloads are bounded to 256 KiB before JSON parsing. */
export const MAX_DECODED_BYTES = 256 * 1024;
/** Encoded payloads longer than this are rejected before any allocation. */
export const MAX_ENCODED_CHARS = 350_000;

export type SessionDecodeFailure =
  'too-large' | 'base64' | 'inflate' | 'json' | 'unknown-version' | 'schema';

export class SessionDecodeError extends Error {
  readonly reason: SessionDecodeFailure;

  constructor(reason: SessionDecodeFailure, message: string) {
    super(message);
    this.name = 'SessionDecodeError';
    this.reason = reason;
  }
}

function bytesToBase64url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

function base64urlToBytes(encoded: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/u.test(encoded)) {
    throw new SessionDecodeError('base64', 'payload contains non-base64url characters');
  }
  const base64 = encoded.replaceAll('-', '+').replaceAll('_', '/');
  let binary: string;
  try {
    binary = atob(base64);
  } catch {
    throw new SessionDecodeError('base64', 'payload is not valid base64url');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Inflate with the output bound enforced DURING decompression: a deflate
 * bomb aborts at the cap instead of materializing attacker-sized output.
 */
function boundedInflate(compressed: Uint8Array): Uint8Array {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const inflator = new Inflate((chunk) => {
    total += chunk.length;
    if (total > MAX_DECODED_BYTES) {
      // Thrown from the callback, this aborts decompression immediately.
      throw new SessionDecodeError(
        'too-large',
        `decoded payload exceeds ${MAX_DECODED_BYTES} bytes`,
      );
    }
    chunks.push(chunk);
  });
  try {
    // fflate's sync push inflates its WHOLE input before calling ondata —
    // pushing the payload in small slices bounds each allocation to about
    // sliceSize × max-deflate-ratio (~1 MB) and lets the cap abort early.
    const SLICE = 1024;
    for (let offset = 0; offset < compressed.length; offset += SLICE) {
      inflator.push(
        compressed.subarray(offset, offset + SLICE),
        offset + SLICE >= compressed.length,
      );
    }
  } catch (error) {
    if (error instanceof SessionDecodeError) throw error;
    throw new SessionDecodeError('inflate', 'payload does not inflate');
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

/** Canonical JSON → deflate → base64url. Deterministic for equal sessions. */
export function encodeSession(session: SessionV2): string {
  const parsed = sessionV2Schema.parse(session); // encode only valid sessions
  const bytes = new TextEncoder().encode(canonicalJson(parsed));
  return bytesToBase64url(deflateSync(bytes));
}

/** Validate an arbitrary parsed object as a session; v1 upgrades in place. */
export function validateSessionObject(parsed: unknown): SessionV2 {
  const version =
    typeof parsed === 'object' && parsed !== null && 'version' in parsed
      ? (parsed as { version: unknown }).version
      : undefined;
  if (version === 1) {
    const result = sessionV1Schema.safeParse(parsed);
    if (!result.success) {
      throw new SessionDecodeError('schema', firstIssue(result.error.issues));
    }
    return upgradeSessionV1(result.data);
  }
  if (version === 2) {
    const result = sessionV2Schema.safeParse(parsed);
    if (!result.success) {
      throw new SessionDecodeError('schema', firstIssue(result.error.issues));
    }
    return result.data;
  }
  throw new SessionDecodeError(
    'unknown-version',
    `unknown session schema version ${String(version)}; versions 1 and 2 exist`,
  );
}

/** The failing field path verbatim, never a coercion (ADR 0004 §2). */
function firstIssue(issues: readonly { path: PropertyKey[]; message: string }[]): string {
  const issue = issues[0];
  if (issue === undefined) return 'schema validation failed';
  const path = issue.path.map(String).join('.');
  return path === '' ? issue.message : `${path}: ${issue.message}`;
}

/** `.slotscope.json` is exactly the v2 session as formatted JSON. */
export function serializeSessionFile(session: SessionV2): string {
  return `${JSON.stringify(sessionV2Schema.parse(session), null, 2)}\n`;
}

export function parseSessionFile(text: string): SessionV2 {
  if (text.length > MAX_DECODED_BYTES) {
    throw new SessionDecodeError('too-large', `file exceeds ${MAX_DECODED_BYTES} characters`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new SessionDecodeError('json', 'file is not valid JSON');
  }
  return validateSessionObject(parsed);
}

/**
 * Strictly bounded decode: length caps before allocation where possible,
 * bounded inflate, JSON parse, then schema validation. Every failure is a
 * typed, recoverable SessionDecodeError — never a crash, never a silently
 * coerced environment.
 */
export function decodeSession(encoded: string): SessionV2 {
  if (encoded.length > MAX_ENCODED_CHARS) {
    throw new SessionDecodeError(
      'too-large',
      `encoded payload exceeds ${MAX_ENCODED_CHARS} characters`,
    );
  }
  const compressed = base64urlToBytes(encoded);
  const bytes = boundedInflate(compressed);
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new SessionDecodeError('json', 'payload is not valid JSON');
  }
  return validateSessionObject(parsed);
}
