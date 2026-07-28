/**
 * Fixture ground-truth verifier and (explicitly requested) regenerator.
 *
 *   node packages/fixtures/scripts/verify-fixtures.ts          # verify goldens
 *   node packages/fixtures/scripts/verify-fixtures.ts --update # rewrite goldens, print semantic diff
 *
 * CI runs verify mode only; goldens change exclusively through --update in a
 * reviewed commit.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import solc from 'solc';
import { normalize, type SolcOutput } from '@slotscope/compiler';
import { SOLC_LONG_VERSION, EXECUTION_ENVIRONMENT } from '@slotscope/domain';
import { canonicalJson } from '@slotscope/domain';
import { SOURCE_PATH as FIXTURE_SOURCE_PATH, buildStandardJsonInput } from '@slotscope/compiler';
import { FIXTURE_NAMES } from '../src/index.ts';

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const update = process.argv.includes('--update');

function sha256(text: string): string {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

interface RawDiagnostic {
  severity: string;
  type: string;
  errorCode?: string;
  message: string;
  formattedMessage?: string;
  sourceLocation?: { file: string; start: number; end: number };
}

async function compileFixture(name: string) {
  const version = solc.version();
  if (version !== SOLC_LONG_VERSION) {
    console.error(`FATAL: solc long version mismatch: got ${version}, need ${SOLC_LONG_VERSION}`);
    process.exit(2);
  }
  const source = readFileSync(join(packageRoot, 'contracts', `${name}.sol`), 'utf8');
  const input = buildStandardJsonInput(source);
  const output = JSON.parse(solc.compile(JSON.stringify(input))) as {
    errors?: RawDiagnostic[];
    sources?: Record<string, { ast?: unknown }>;
    contracts?: Record<string, Record<string, unknown>>;
  };

  const diagnostics = (output.errors ?? []).map((error) => ({
    severity: error.severity,
    code: error.errorCode ?? null,
    message: error.message,
    sourceLocation: error.sourceLocation
      ? {
          file: error.sourceLocation.file,
          start: error.sourceLocation.start,
          end: error.sourceLocation.end,
        }
      : null,
  }));

  const contracts: Record<string, unknown> = {};
  const layouts: Record<string, unknown> = {};
  const objects: Record<string, string> = {};
  const sourceMaps: Record<string, string> = {};
  const fileContracts = output.contracts?.[FIXTURE_SOURCE_PATH] ?? {};
  for (const contractName of Object.keys(fileContracts).sort()) {
    const artifact = fileContracts[contractName] as {
      storageLayout?: unknown;
      evm?: { deployedBytecode?: { object?: string; opcodes?: string; sourceMap?: string } };
    };
    const fqn = `${FIXTURE_SOURCE_PATH}:${contractName}`;
    const deployed = artifact.evm?.deployedBytecode ?? {};
    contracts[fqn] = {
      storageLayout: artifact.storageLayout ?? null,
      deployedBytecode: {
        object: deployed.object ?? '',
        opcodes: deployed.opcodes ?? '',
        sourceMap: deployed.sourceMap ?? '',
      },
      deployable: (deployed.object ?? '').length > 0,
    };
    layouts[fqn] = artifact.storageLayout ?? null;
    objects[fqn] = deployed.object ?? '';
    sourceMaps[fqn] = deployed.sourceMap ?? '';
  }

  const ast = output.sources?.[FIXTURE_SOURCE_PATH]?.ast ?? null;
  const extract = {
    solcLongVersion: version,
    sourcePath: FIXTURE_SOURCE_PATH,
    diagnostics,
    contracts,
    astSha256: ast === null ? null : sha256(canonicalJson(ast)),
  };

  // Normalized-model hashes (T05): computed through the product's own
  // normalization pipeline so any decoder drift is release-blocking.
  const hasContracts = Object.keys(contracts).length > 0;
  let normalizedInstructionHash: string | null = null;
  let normalizedRelationHash: string | null = null;
  if (hasContracts) {
    const normalized = await normalize('fixture', source, output as SolcOutput);
    const instructionsByFqn: Record<string, unknown> = {};
    const relationsByFqn: Record<string, unknown> = {};
    for (const artifact of normalized.artifacts) {
      instructionsByFqn[artifact.fullyQualifiedName] = artifact.instructions;
      relationsByFqn[artifact.fullyQualifiedName] = artifact.relations;
    }
    normalizedInstructionHash = sha256(canonicalJson(instructionsByFqn));
    normalizedRelationHash = sha256(canonicalJson(relationsByFqn));
  }
  void objects;
  void sourceMaps;

  const manifest = {
    fixture: name,
    sourcePath: FIXTURE_SOURCE_PATH,
    solcVersion: SOLC_LONG_VERSION,
    evmVersion: EXECUTION_ENVIRONMENT.evmVersion,
    optimizer: { enabled: false },
    viaIR: false,
    sourceHash: sha256(source),
    expectedLayoutHash: hasContracts ? sha256(canonicalJson(layouts)) : null,
    expectedInstructionHash: normalizedInstructionHash,
    expectedRelationHash: normalizedRelationHash,
    expectedDiagnosticsHash: sha256(canonicalJson(diagnostics)),
    expectedStatuses: [],
  };

  return { extract, manifest };
}

function semanticDiff(pathPrefix: string, before: unknown, after: unknown, out: string[]): void {
  if (canonicalJson(before) === canonicalJson(after)) return;
  const bothObjects =
    before !== null &&
    after !== null &&
    typeof before === 'object' &&
    typeof after === 'object' &&
    !Array.isArray(before) &&
    !Array.isArray(after);
  if (!bothObjects) {
    out.push(
      `  ${pathPrefix}: ${JSON.stringify(before)?.slice(0, 120)} -> ${JSON.stringify(after)?.slice(0, 120)}`,
    );
    return;
  }
  const keys = new Set([
    ...Object.keys(before as Record<string, unknown>),
    ...Object.keys(after as Record<string, unknown>),
  ]);
  for (const key of [...keys].sort()) {
    semanticDiff(
      `${pathPrefix}.${key}`,
      (before as Record<string, unknown>)[key],
      (after as Record<string, unknown>)[key],
      out,
    );
  }
}

let failed = false;
for (const name of FIXTURE_NAMES) {
  const { extract, manifest } = await compileFixture(name);
  const extractPath = join(packageRoot, 'expected', `${name}.extract.json`);
  const manifestPath = join(packageRoot, 'manifests', `${name}.json`);

  for (const [path, value] of [
    [extractPath, extract],
    [manifestPath, manifest],
  ] as const) {
    const next = `${JSON.stringify(JSON.parse(canonicalJson(value)), null, 2)}\n`;
    if (update) {
      const previous = existsSync(path) ? readFileSync(path, 'utf8') : null;
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, next);
      if (previous !== null && previous !== next) {
        const diff: string[] = [];
        semanticDiff(name, JSON.parse(previous), JSON.parse(next), diff);
        console.log(`UPDATED ${path}:`);
        for (const line of diff.slice(0, 40)) console.log(line);
      } else if (previous === null) {
        console.log(`CREATED ${path}`);
      } else {
        console.log(`unchanged ${path}`);
      }
    } else {
      if (!existsSync(path)) {
        console.error(`MISSING golden: ${path} (run with --update in a reviewed change)`);
        failed = true;
        continue;
      }
      const current = readFileSync(path, 'utf8');
      if (current !== next) {
        failed = true;
        const diff: string[] = [];
        semanticDiff(name, JSON.parse(current), JSON.parse(next), diff);
        console.error(`DRIFT in ${path}:`);
        for (const line of diff.slice(0, 40)) console.error(line);
      }
    }
  }
}

if (failed) {
  console.error('Fixture verification FAILED.');
  process.exit(1);
}
console.log(update ? 'Fixture goldens written.' : 'Fixture goldens verified: no drift.');
