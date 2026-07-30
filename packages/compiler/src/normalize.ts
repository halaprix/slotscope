import {
  DEFAULT_COMPILE_SETTINGS,
  EXECUTION_ENVIRONMENT,
  SOLC_LONG_VERSION,
  describeEnvironment,
  type CompileSettings,
  deepFreeze,
  type CompilationResult,
  type CompilerDiagnostic,
  type ContractArtifact,
  type RawStorageLayout,
  type SourceAssemblyRelation,
} from '@slotscope/domain';
import { decodeInstructions, splitDeployedBytecode } from './bytecode.ts';
import type { SolcOutput } from './protocol.ts';
import { decodeSourceMap } from './source-map.ts';
import { SOURCE_PATH } from './standard-json.ts';
import { bytesToHex, strip0x } from '@slotscope/domain';

export class NormalizationError extends Error {
  readonly artifact: string | null;

  constructor(artifact: string | null, message: string) {
    super(artifact === null ? message : `${artifact}: ${message}`);
    this.name = 'NormalizationError';
    this.artifact = artifact;
  }
}

const SEVERITY_RANK: Record<string, number> = { error: 0, warning: 1, info: 2 };

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return bytesToHex(new Uint8Array(digest));
}

interface AstNode {
  nodeType?: string;
  name?: string;
  src?: string;
  id?: number;
  nodes?: AstNode[];
}

interface ContractAstFacts {
  /** Byte spans of contract declarations, in source order. */
  spans: { name: string; byteStart: number; byteLength: number }[];
  /** AST variable-declaration id → declaring contract name. */
  declaringContracts: Record<number, string>;
}

/** Single walk over the file AST for every contract-declaration fact. */
function walkContractAst(output: SolcOutput): ContractAstFacts {
  const spans: ContractAstFacts['spans'] = [];
  const declaringContracts: Record<number, string> = {};
  const ast = output.sources?.[SOURCE_PATH]?.ast as AstNode | undefined;
  for (const node of ast?.nodes ?? []) {
    if (node.nodeType !== 'ContractDefinition' || node.name === undefined) continue;
    const [start, length] = (node.src ?? '0:0:0').split(':');
    spans.push({
      name: node.name,
      byteStart: parseInt(start ?? '0', 10),
      byteLength: parseInt(length ?? '0', 10),
    });
    for (const member of node.nodes ?? []) {
      if (member.nodeType === 'VariableDeclaration' && member.id !== undefined) {
        declaringContracts[member.id] = node.name;
      }
    }
  }
  spans.sort((a, b) => a.byteStart - b.byteStart);
  return { spans, declaringContracts };
}

function normalizeDiagnostics(output: SolcOutput): CompilerDiagnostic[] {
  const diagnostics: CompilerDiagnostic[] = (output.errors ?? []).map((raw) => ({
    severity: raw.severity,
    code: raw.errorCode ?? null,
    message: raw.message,
    // solc reports whole-file diagnostics (e.g. missing SPDX) with start -1;
    // those have no usable range and normalize to a null location.
    location:
      raw.sourceLocation && raw.sourceLocation.start >= 0
        ? {
            file: raw.sourceLocation.file,
            byteStart: raw.sourceLocation.start,
            byteLength: Math.max(0, raw.sourceLocation.end - raw.sourceLocation.start),
          }
        : null,
  }));
  diagnostics.sort((a, b) => {
    const aStart = a.location?.byteStart ?? -1;
    const bStart = b.location?.byteStart ?? -1;
    if (aStart !== bStart) return aStart - bStart;
    const severity = (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9);
    if (severity !== 0) return severity;
    return (a.code ?? '').localeCompare(b.code ?? '');
  });
  return diagnostics;
}

/**
 * Raw solc output → immutable, deterministic CompilationResult.
 *
 * Throws NormalizationError when any artifact is malformed (bad hex,
 * instruction/source-map count mismatch): malformed output must never reach
 * the UI as a valid model.
 */
export async function normalize(
  jobId: string,
  sourceUtf8: string,
  output: SolcOutput,
  settings: CompileSettings = DEFAULT_COMPILE_SETTINGS,
): Promise<CompilationResult> {
  const environment = describeEnvironment(settings);
  const isDefaultSettings =
    settings.optimizerEnabled === DEFAULT_COMPILE_SETTINGS.optimizerEnabled &&
    settings.viaIR === DEFAULT_COMPILE_SETTINGS.viaIR;
  const sourceHash = await sha256Hex(sourceUtf8);
  const astFacts = walkContractAst(output);
  const positions = new Map(astFacts.spans.map((span) => [span.name, span.byteStart]));
  const diagnostics = normalizeDiagnostics(output);

  const artifacts: ContractArtifact[] = [];
  const fileContracts = output.contracts?.[SOURCE_PATH] ?? {};
  for (const [contractName, raw] of Object.entries(fileContracts)) {
    const fullyQualifiedName = `${SOURCE_PATH}:${contractName}` as const;
    const objectHex = raw.evm?.deployedBytecode?.object ?? '';
    const sourceMap = raw.evm?.deployedBytecode?.sourceMap ?? '';
    const deployable = objectHex.length > 0;

    let instructions: ContractArtifact['instructions'] = [];
    let relations: readonly SourceAssemblyRelation[] = [];
    if (deployable) {
      if (sourceMap === '') {
        // An empty map would decode as one inherited entry and silently
        // discard the rest of the code as data — fail closed instead.
        throw new NormalizationError(fullyQualifiedName, 'deployed source map is missing');
      }
      let entries;
      try {
        entries = decodeSourceMap(sourceMap);
      } catch (error) {
        throw new NormalizationError(fullyQualifiedName, String(error));
      }
      let decoded;
      try {
        // The solc metadata blob is split off first. The source map covers
        // exactly the executable instructions, so it dictates how many to
        // decode; whatever bytes follow are the data section (embedded
        // constants such as long strings, plus the designated 0xfe
        // separator) — data, never instructions. Decoding fewer than the
        // map demands still fails closed below.
        decoded = decodeInstructions(splitDeployedBytecode(objectHex).codeHex, entries.length);
      } catch (error) {
        throw new NormalizationError(fullyQualifiedName, String(error));
      }
      if (entries.length !== decoded.length) {
        throw new NormalizationError(
          fullyQualifiedName,
          `source map has ${entries.length} entries for ${decoded.length} instructions`,
        );
      }
      instructions = decoded;
      // The single user source is file index 0. Index -1 is explicitly
      // compiler-generated; positive indexes are solc's internal generated
      // utility sources (present even without via-IR) — also not user source.
      relations = entries.map((entry, instructionIndex) => ({
        instructionIndex,
        mapped: entry.fileIndex === 0,
        byteStart: entry.byteStart,
        byteLength: entry.byteLength,
        fileIndex: entry.fileIndex,
        jump: entry.jump,
        modifierDepth: entry.modifierDepth,
      }));
    }

    artifacts.push({
      // Default settings keep the historical id string (golden stability);
      // non-default compiles hash the honest descriptor instead.
      id: await sha256Hex(
        `${sourceHash}\n${fullyQualifiedName}\n${JSON.stringify(
          isDefaultSettings ? EXECUTION_ENVIRONMENT : environment,
        )}`,
      ),
      fullyQualifiedName,
      contractName,
      deployable,
      deployedByteLength: strip0x(objectHex).length / 2,
      creationBytecodeHex: raw.evm?.bytecode?.object ?? '',
      abi: (raw.abi ?? []) as ContractArtifact['abi'],
      instructions,
      relations,
      storageLayout: (raw.storageLayout as RawStorageLayout | undefined) ?? null,
      transientStorageLayout: (raw.transientStorageLayout as RawStorageLayout | undefined) ?? null,
    });
  }

  artifacts.sort((a, b) => {
    const aPos = positions.get(a.contractName) ?? Number.MAX_SAFE_INTEGER;
    const bPos = positions.get(b.contractName) ?? Number.MAX_SAFE_INTEGER;
    if (aPos !== bPos) return aPos - bPos;
    return a.fullyQualifiedName.localeCompare(b.fullyQualifiedName);
  });

  return deepFreeze({
    jobId,
    environment,
    compilerLongVersion: SOLC_LONG_VERSION,
    source: { id: 0, path: SOURCE_PATH, utf8: sourceUtf8, sha256: sourceHash },
    diagnostics,
    artifacts,
    declaringContracts: astFacts.declaringContracts,
    contractSpans: astFacts.spans,
  });
}
