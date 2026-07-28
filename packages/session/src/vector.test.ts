import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { decodeSession, encodeSession } from './codec.ts';
import { sessionV1Schema, sessionV2Schema, upgradeSessionV1 } from './schema.ts';

const expectedDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'expected');
const vectorPath = join(expectedDir, 'session-v1-vector.json');
const vectorV2Path = join(expectedDir, 'session-v2-vector.json');

describe('canonical session vector (checked in)', () => {
  const vector = JSON.parse(readFileSync(vectorPath, 'utf8')) as {
    session: unknown;
    encoded: string;
    encodedSha256: string;
    encodedLength: number;
  };

  it('still decodes the checked-in v1 string — upgraded in place (ADR 0004)', () => {
    expect(decodeSession(vector.encoded)).toEqual(
      upgradeSessionV1(sessionV1Schema.parse(vector.session)),
    );
  });

  it('reports the URL payload size (no 2000-character claim in v0.1)', () => {
    expect(vector.encoded.length).toBe(vector.encodedLength);
  });
});

describe('canonical v2 session vector (checked in)', () => {
  const vector = JSON.parse(readFileSync(vectorV2Path, 'utf8')) as {
    session: unknown;
    encoded: string;
    encodedSha256: string;
    encodedLength: number;
  };

  it('encodes the canonical v2 session to the exact checked-in string', () => {
    const session = sessionV2Schema.parse(vector.session);
    expect(encodeSession(session)).toBe(vector.encoded);
    expect(`sha256:${createHash('sha256').update(vector.encoded).digest('hex')}`).toBe(
      vector.encodedSha256,
    );
  });

  it('decodes the checked-in v2 string back to the canonical session', () => {
    expect(decodeSession(vector.encoded)).toEqual(vector.session);
  });

  it('stays within the URL budget for the canonical fixture', () => {
    expect(vector.encoded.length).toBe(vector.encodedLength);
  });
});
