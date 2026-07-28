/**
 * Exact static storage-layout decoding (solc storageLayout -> slot/cell model).
 */
export {
  DEFAULT_LIMITS,
  LayoutDecodeError,
  decodeStorageLayout,
  type DecodeLimits,
} from './decode.ts';
export { groupCellsBySlot } from './group.ts';
