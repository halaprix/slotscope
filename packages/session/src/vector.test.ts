import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { decodeSession, encodeSession } from './codec.ts';
import { sessionV1Schema } from './schema.ts';

const vectorPath = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'expected',
  'session-v1-vector.json',
);

describe('canonical session vector (checked in)', () => {
  const vector = JSON.parse(readFileSync(vectorPath, 'utf8')) as {
    session: unknown;
    encoded: string;
    encodedSha256: string;
    encodedLength: number;
  };

  it('encodes the canonical session to the exact checked-in string', () => {
    const session = sessionV1Schema.parse(vector.session);
    expect(encodeSession(session)).toBe(vector.encoded);
    expect(`sha256:${createHash('sha256').update(vector.encoded).digest('hex')}`).toBe(
      vector.encodedSha256,
    );
  });

  it('decodes the checked-in string back to the canonical session', () => {
    expect(decodeSession(vector.encoded)).toEqual(vector.session);
  });

  it('reports the URL payload size (no 2000-character claim in v0.1)', () => {
    expect(vector.encoded.length).toBe(vector.encodedLength);
  });
});
