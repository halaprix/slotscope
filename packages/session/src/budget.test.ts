import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { encodeSession } from './codec.ts';
import { URL_BUDGET_CHARS, buildSession } from './schema.ts';

const contractsDir = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'fixtures',
  'contracts',
);

describe('URL budget over the bundled teaching fixtures (roadmap E2)', () => {
  it('at least 80% of bundled fixtures fit the 2,000-character budget', () => {
    const sources = readdirSync(contractsDir).filter((name) => name.endsWith('.sol'));
    expect(sources.length).toBeGreaterThan(0);
    const fits = sources.filter((name) => {
      const sourceUtf8 = readFileSync(join(contractsDir, name), 'utf8');
      const encoded = encodeSession(
        buildSession({ sourceUtf8, selectedContract: null, pin: null }),
      );
      return encoded.length <= URL_BUDGET_CHARS;
    });
    expect(fits.length / sources.length).toBeGreaterThanOrEqual(0.8);
  });
});
