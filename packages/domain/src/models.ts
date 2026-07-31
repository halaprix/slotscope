import type { EnvironmentDescriptor } from './environment.ts';

/** Normalized, ordered solc diagnostic (UTF-8 byte offsets, as solc reports). */
export interface CompilerDiagnostic {
  readonly severity: 'error' | 'warning' | 'info';
  readonly code: string | null;
  readonly message: string;
  /** null when solc reports no source location (e.g. file-level errors). */
  readonly location: {
    readonly file: string;
    readonly byteStart: number;
    readonly byteLength: number;
  } | null;
}

/** One decoded deployed-bytecode instruction. */
export interface AssemblyInstruction {
  readonly index: number;
  /** Program counter: byte offset of the opcode in deployed bytecode. */
  readonly pc: number;
  readonly opcode: string;
  /** Hex immediate for PUSH1..PUSH32 (without 0x); null otherwise. */
  readonly pushData: string | null;
}

/**
 * Exactly one relation per instruction, joined positionally from solc's
 * deployed source map. `mapped` is true only for file index 0 (the single
 * user source); -1 and positive indexes (generated utility sources) are
 * compiler-generated. Byte offsets are UTF-8 offsets into that file.
 */
export interface SourceAssemblyRelation {
  readonly instructionIndex: number;
  readonly mapped: boolean;
  readonly byteStart: number;
  readonly byteLength: number;
  readonly fileIndex: number;
  readonly jump: '-' | 'i' | 'o';
  readonly modifierDepth: number;
}

/** Raw solc storageLayout, decoded into an exact slot model by T08. */
export interface RawStorageLayout {
  readonly storage: readonly {
    readonly astId: number;
    readonly contract: string;
    readonly label: string;
    readonly offset: number;
    readonly slot: string;
    readonly type: string;
  }[];
  readonly types: Readonly<
    Record<
      string,
      {
        readonly encoding?: string;
        readonly label?: string;
        readonly numberOfBytes: string;
        readonly base?: string;
        readonly key?: string;
        readonly value?: string;
        readonly members?: readonly {
          readonly astId: number;
          readonly contract: string;
          readonly label: string;
          readonly offset: number;
          readonly slot: string;
          readonly type: string;
        }[];
      }
    >
  > | null;
}

/** Raw solc ABI item (loosely typed; the executor's codec interprets it). */
export interface AbiItem {
  readonly type: string;
  readonly name?: string;
  readonly inputs?: readonly { readonly name: string; readonly type: string }[];
  readonly outputs?: readonly { readonly name: string; readonly type: string }[];
  readonly stateMutability?: string;
}

export interface ContractArtifact {
  /** Deterministic hash of source hash + fully qualified name + environment. */
  readonly id: string;
  readonly fullyQualifiedName: `Main.sol:${string}`;
  readonly contractName: string;
  readonly deployable: boolean;
  /** Size of the full deployed bytecode object in bytes (incl. metadata). */
  readonly deployedByteLength: number;
  /** Creation bytecode (hex, no 0x); empty for non-deployable artifacts. */
  readonly creationBytecodeHex: string;
  /** Raw solc ABI. */
  readonly abi: readonly AbiItem[];
  readonly instructions: readonly AssemblyInstruction[];
  readonly relations: readonly SourceAssemblyRelation[];
  readonly storageLayout: RawStorageLayout | null;
  /**
   * solc `transientStorageLayout` (EIP-1153). A separate address space with
   * its own slot numbering from 0 — never merge it with `storageLayout`.
   * Value types only: Solidity rejects transient mappings, structs and arrays.
   */
  readonly transientStorageLayout: RawStorageLayout | null;
}

export interface CompilationResult {
  readonly jobId: string;
  readonly environment: EnvironmentDescriptor;
  readonly compilerLongVersion: '0.8.36+commit.8a079791.Emscripten.clang';
  readonly source: {
    readonly id: number;
    readonly path: 'Main.sol';
    readonly utf8: string;
    readonly sha256: string;
  };
  readonly diagnostics: readonly CompilerDiagnostic[];
  readonly artifacts: readonly ContractArtifact[];
  /**
   * AST variable-declaration id → declaring contract name (from the file
   * AST). solc layout entries name only the layout owner; this map recovers
   * the declaring base contract for inheritance attribution (T08).
   */
  readonly declaringContracts: Readonly<Record<number, string>>;
  /**
   * Source byte span of each contract declaration (from the file AST), in
   * source order. Feeds the editor's owner spine (DS3).
   */
  readonly contractSpans: readonly {
    readonly name: string;
    readonly byteStart: number;
    readonly byteLength: number;
  }[];
}
