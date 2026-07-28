export type MotionPreference = 'no-preference' | 'reduce';

/**
 * Effective motion is `reduce` when EITHER the OS/browser preference is
 * reduce OR a local UI override requests it. A shared URL never overrides the
 * recipient's preference, and the local override can only add reduction —
 * it can never re-enable motion against the system preference.
 */
export function effectiveMotion(
  systemPrefersReduce: boolean,
  localOverrideReduce: boolean,
): MotionPreference {
  return systemPrefersReduce || localOverrideReduce ? 'reduce' : 'no-preference';
}
