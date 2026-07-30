/**
 * Layer-3 semantic resolution (v0.5): pure naming over frozen observations.
 */
export {
  buildStaticIndex,
  displayTypedValue,
  resolveAccesses,
  sliceWord,
  type StaticLayoutIndex,
} from './resolve.ts';
export {
  referenceVariablesBySlot,
  resolveDerivedSlot,
  resolveReferenceBaseSlot,
} from './chains.ts';
export { decodeStringSlot, type StringForm } from './strings.ts';
