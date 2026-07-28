import { canonicalJson } from '@slotscope/domain';
import { deflateSync, inflateSync } from 'fflate';
import { sessionV1Schema, type SessionV1 } from './schema.ts';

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

/** Canonical JSON → deflate → base64url. Deterministic for equal sessions. */
export function encodeSession(session: SessionV1): string {
  const parsed = sessionV1Schema.parse(session); // encode only valid sessions
  const bytes = new TextEncoder().encode(canonicalJson(parsed));
  return bytesToBase64url(deflateSync(bytes));
}

/**
 * Strictly bounded decode: length caps before allocation where possible,
 * bounded inflate, JSON parse, then schema validation. Every failure is a
 * typed, recoverable SessionDecodeError — never a crash, never a silently
 * coerced environment.
 */
export function decodeSession(encoded: string): SessionV1 {
  if (encoded.length > MAX_ENCODED_CHARS) {
    throw new SessionDecodeError(
      'too-large',
      `encoded payload exceeds ${MAX_ENCODED_CHARS} characters`,
    );
  }
  const compressed = base64urlToBytes(encoded);
  let bytes: Uint8Array;
  try {
    bytes = inflateSync(compressed);
  } catch {
    throw new SessionDecodeError('inflate', 'payload does not inflate');
  }
  if (bytes.length > MAX_DECODED_BYTES) {
    throw new SessionDecodeError('too-large', `decoded payload exceeds ${MAX_DECODED_BYTES} bytes`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new SessionDecodeError('json', 'payload is not valid JSON');
  }
  if (
    typeof parsed === 'object' &&
    parsed !== null &&
    'version' in parsed &&
    (parsed as { version: unknown }).version !== 1
  ) {
    throw new SessionDecodeError(
      'unknown-version',
      `unknown session schema version ${String((parsed as { version: unknown }).version)}; only version 1 exists`,
    );
  }
  const result = sessionV1Schema.safeParse(parsed);
  if (!result.success) {
    throw new SessionDecodeError(
      'schema',
      result.error.issues[0]?.message ?? 'schema validation failed',
    );
  }
  return result.data;
}
