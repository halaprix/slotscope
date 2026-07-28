import { deflateSync } from 'fflate';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_SOURCE_CHARS, buildSession } from './schema.ts';
import { SessionDecodeError, decodeSession, encodeSession } from './codec.ts';

function session(source = 'contract A {}') {
  return buildSession({
    sourceUtf8: source,
    selectedContract: 'Main.sol:A',
    pin: { contract: 'Main.sol:A', instructionIndex: 3 },
  });
}

describe('encode/decode round-trip', () => {
  it('round-trips a representative session exactly', () => {
    const input = session();
    expect(decodeSession(encodeSession(input))).toEqual(input);
  });

  it('is deterministic: equal sessions encode to the identical string', () => {
    expect(encodeSession(session())).toBe(encodeSession(session()));
  });

  it('round-trips arbitrary Unicode sources (property)', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 2_000, unit: 'binary' }), (source) => {
        const input = buildSession({ sourceUtf8: source, selectedContract: null, pin: null });
        expect(decodeSession(encodeSession(input))).toEqual(input);
      }),
    );
  });

  it('round-trips corruption into typed errors, never crashes (property)', () => {
    const encoded = encodeSession(session());
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: encoded.length - 1 }),
        fc.integer({ min: 1, max: 30 }),
        (position, deletions) => {
          const corrupted = encoded.slice(0, position) + encoded.slice(position + deletions);
          try {
            decodeSession(corrupted);
          } catch (error) {
            expect(error).toBeInstanceOf(SessionDecodeError);
          }
        },
      ),
    );
  });
});

describe('bounds and rejection', () => {
  it('rejects payloads with invalid characters', () => {
    expect(() => decodeSession('not base64url!!')).toThrowError(SessionDecodeError);
  });

  it('rejects truncated payloads', () => {
    const encoded = encodeSession(session());
    expect(() => decodeSession(encoded.slice(0, 10))).toThrowError(SessionDecodeError);
  });

  it('rejects oversize encoded payloads before allocation', () => {
    const huge = 'A'.repeat(400_000);
    try {
      decodeSession(huge);
      throw new Error('expected rejection');
    } catch (error) {
      expect((error as SessionDecodeError).reason).toBe('too-large');
    }
  });

  it('rejects a decompression bomb by decoded size', () => {
    // A session whose source is at the schema max still encodes small, but a
    // hand-built payload of 300 KiB of zeros inflates past the decoded cap.
    const bomb = deflateSync(new Uint8Array(300 * 1024));
    const encoded = Buffer.from(bomb).toString('base64url');
    try {
      decodeSession(encoded);
      throw new Error('expected rejection');
    } catch (error) {
      expect((error as SessionDecodeError).reason).toBe('too-large');
    }
  });

  it('rejects unknown schema versions with a recoverable message', () => {
    const payload = JSON.stringify({ version: 3, future: true });
    const encoded = Buffer.from(deflateSync(new TextEncoder().encode(payload))).toString(
      'base64url',
    );
    try {
      decodeSession(encoded);
      throw new Error('expected rejection');
    } catch (error) {
      expect((error as SessionDecodeError).reason).toBe('unknown-version');
      expect((error as SessionDecodeError).message).toContain('versions 1 and 2 exist');
    }
  });

  it('rejects a malformed v2 payload with the failing field path', () => {
    const payload = JSON.stringify({
      version: 2,
      project: { sources: [{ path: 'Main.sol', content: 'contract A {}' }] },
      environment: {
        solcLongVersion: '0.8.36+commit.8a079791.Emscripten.clang',
        evmVersion: 'cancun',
        optimizer: { enabled: true, runs: 0 }, // runs below minimum
        viaIR: false,
      },
      calls: [],
      uiState: { selectedContract: null, pin: null, cursor: null },
    });
    const encoded = Buffer.from(deflateSync(new TextEncoder().encode(payload))).toString(
      'base64url',
    );
    try {
      decodeSession(encoded);
      throw new Error('expected rejection');
    } catch (error) {
      expect((error as SessionDecodeError).reason).toBe('schema');
      expect((error as SessionDecodeError).message).toContain('environment.optimizer.runs');
    }
  });

  it('rejects environment tampering instead of coercing it', () => {
    const tampered = {
      ...session(),
      environment: {
        solcLongVersion: '0.8.35+commit.deadbeef.Emscripten.clang',
        evmVersion: 'cancun',
        optimizer: { enabled: false },
        viaIR: false,
      },
    };
    const encoded = Buffer.from(
      deflateSync(new TextEncoder().encode(JSON.stringify(tampered))),
    ).toString('base64url');
    try {
      decodeSession(encoded);
      throw new Error('expected rejection');
    } catch (error) {
      expect((error as SessionDecodeError).reason).toBe('schema');
    }
  });

  it('rejects more or fewer than one source and non-empty calls', () => {
    const base = session();
    for (const bad of [
      { ...base, project: { sources: [] } },
      {
        ...base,
        project: {
          sources: [
            { path: 'Main.sol', content: 'a' },
            { path: 'Main.sol', content: 'b' },
          ],
        },
      },
      { ...base, calls: [{ anything: true }] },
    ]) {
      const encoded = Buffer.from(
        deflateSync(new TextEncoder().encode(JSON.stringify(bad))),
      ).toString('base64url');
      expect(() => decodeSession(encoded)).toThrowError(SessionDecodeError);
    }
  });

  it('never encodes a reduced-motion or theme preference', () => {
    const encoded = encodeSession(session());
    const json = JSON.stringify(decodeSession(encoded));
    expect(json).not.toContain('motion');
    expect(json).not.toContain('theme');
  });

  it('rejects sources beyond the schema cap', () => {
    expect(() =>
      encodeSession(
        buildSession({
          sourceUtf8: 'x'.repeat(MAX_SOURCE_CHARS + 1),
          selectedContract: null,
          pin: null,
        }),
      ),
    ).toThrow();
  });
});

describe('decompression bounds (V13 review fix)', () => {
  it('aborts a deflate bomb at the cap instead of materializing it', () => {
    // ~50MB of zeros compresses to a few KB — must die at MAX_DECODED_BYTES.
    const bomb = deflateSync(new Uint8Array(50 * 1024 * 1024));
    const encoded = Buffer.from(bomb).toString('base64url');
    try {
      decodeSession(encoded);
      throw new Error('expected rejection');
    } catch (error) {
      expect((error as SessionDecodeError).reason).toBe('too-large');
    }
  });
});
