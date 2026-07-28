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
  encodeTrace,
  replayToCursor,
  type CapturedStep,
} from './trace.ts';
