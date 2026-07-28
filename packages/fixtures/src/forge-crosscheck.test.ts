import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Independent cross-check: Foundry's `forge inspect` must agree with the
 * compiler-reported storage positions for the final public contract. Forge
 * being unavailable is a hard failure, never a silent skip (plan T12 risk
 * rule: no compiler fallback).
 */
const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

interface ForgeLayoutEntry {
  label: string;
  slot: string;
  offset: number;
  contract: string;
}

describe('forge storage-layout cross-check', () => {
  it(
    'forge 1.5.1 agrees with solc on PackedInheritance storage positions',
    { timeout: 120_000 },
    () => {
      const versionProbe = spawnSync('forge', ['--version'], { encoding: 'utf8' });
      expect(
        versionProbe.error,
        'forge must be installed for the ground-truth gate',
      ).toBeUndefined();
      expect(versionProbe.stdout).toContain('1.5.1');

      const result = spawnSync(
        'forge',
        [
          'inspect',
          'contracts/PackedInheritance.sol:PackedInheritance',
          'storage-layout',
          '--json',
        ],
        { cwd: packageRoot, encoding: 'utf8' },
      );
      expect(result.status, `forge inspect failed: ${result.stderr}`).toBe(0);

      const forgeLayout = JSON.parse(result.stdout) as { storage: ForgeLayoutEntry[] };
      const forgePositions = new Map(
        forgeLayout.storage.map((item) => [item.label, { slot: item.slot, offset: item.offset }]),
      );

      const golden = JSON.parse(
        readFileSync(join(packageRoot, 'expected', 'PackedInheritance.extract.json'), 'utf8'),
      ) as {
        contracts: Record<
          string,
          { storageLayout: { storage: { label: string; slot: string; offset: number }[] } }
        >;
      };
      const goldenContract = golden.contracts['Main.sol:PackedInheritance'];
      if (!goldenContract) throw new Error('golden extract is missing Main.sol:PackedInheritance');
      const solcStorage = goldenContract.storageLayout.storage;

      expect(solcStorage.length).toBeGreaterThan(0);
      expect(forgeLayout.storage.length).toBe(solcStorage.length);
      for (const item of solcStorage) {
        expect(forgePositions.get(item.label), `forge is missing ${item.label}`).toEqual({
          slot: item.slot,
          offset: item.offset,
        });
      }
    },
  );
});
