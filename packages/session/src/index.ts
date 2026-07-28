/**
 * URL session schema v1: canonical JSON, deflate, base64url, bounded decode.
 */
export {
  MAX_DECODED_BYTES,
  MAX_ENCODED_CHARS,
  SessionDecodeError,
  decodeSession,
  encodeSession,
  type SessionDecodeFailure,
} from './codec.ts';
export {
  MAX_SOURCE_CHARS,
  SESSION_SCHEMA_VERSION,
  buildSession,
  sessionV1Schema,
  type SessionV1,
} from './schema.ts';
