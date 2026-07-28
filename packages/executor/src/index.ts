/**
 * Local EVM execution (v0.2 Stepper): EthereumJS pinned to Cancun behind the
 * domain ExecutorAdapter seam. No React, no network.
 */
export {
  DEPLOYER_ADDRESS_HEX,
  EthereumJsExecutor,
  createCancunExecutor,
} from './ethereumjs-adapter.ts';
export {
  DEFAULT_KEYFRAME_INTERVAL,
  MAX_CAPTURED_STEPS,
  encodeTrace,
  replayToCursor,
  type CapturedStep,
} from './trace.ts';
export { displayStaticWord } from './abi.ts';
export {
  ExecutionClient,
  ExecutionError,
  createExecutionClient,
  type ExecuteInput,
  type ExecutionStatus,
  type ExecutionWorkerLike,
} from './execution-client.ts';
export type { ExecutionWorkerRequest, ExecutionWorkerResponse } from './protocol.ts';
export {
  AbiUnsupportedError,
  AbiValueError,
  decodeOutputs,
  encodeCall,
  functionSignature,
  isSupportedStaticType,
  selectorHex,
  type AbiFunction,
  type AbiParameter,
  type DecodedValue,
} from './abi.ts';
export { stepNext, stepOut, stepOver, stepPrev } from './step-modes.ts';
export { analyzeCapture, renderSlotExpr } from './observations.ts';
export { strip0x, toWordHex } from './hex.ts';
export { analyzeRevert, type AbiError, type RevertForensics, type RevertKind } from './revert.ts';
export {
  analyzeLogs,
  decodeEventLog,
  type AbiEvent,
  type DecodedEvent,
  type DecodedEventField,
} from './logs.ts';
