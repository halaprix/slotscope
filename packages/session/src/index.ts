/**
 * URL session schema (v2, ADR 0004; v1 payloads upgrade on decode):
 * canonical JSON, deflate, base64url, bounded decode. `.slotscope.json`
 * files carry the identical object, formatted.
 */
export {
  MAX_DECODED_BYTES,
  MAX_ENCODED_CHARS,
  SessionDecodeError,
  decodeSession,
  encodeSession,
  parseSessionFile,
  serializeSessionFile,
  validateSessionObject,
  type SessionDecodeFailure,
} from './codec.ts';
export {
  MAX_SOURCE_CHARS,
  SESSION_SCHEMA_VERSION,
  SESSION_SCHEMA_VERSION_V2,
  URL_BUDGET_CHARS,
  buildSession,
  sessionV1Schema,
  sessionV2Schema,
  upgradeSessionV1,
  type SessionV1,
  type SessionV2,
} from './schema.ts';
