/**
 * Fixture identity, canonicalization, and the fixed Standard JSON builder for
 * the public fixture corpus (contracts/, expected/, manifests/).
 */
export { canonicalJson } from './canonical.ts';
export {
  FIXTURE_NAMES,
  FIXTURE_SOURCE_PATH,
  buildFixtureStandardJson,
  type FixtureName,
} from './standard-json.ts';
