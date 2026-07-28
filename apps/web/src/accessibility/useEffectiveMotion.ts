import { useEffect, useState } from 'react';
import { effectiveMotion, type MotionPreference } from '@slotscope/ui';

/**
 * Tracks the system reduced-motion preference plus the local override and
 * stamps the effective value on <html data-motion="...">, which collapses
 * every --ss-duration-* token to zero in reduce mode.
 *
 * The override is local/ephemeral: it is never encoded into a share URL.
 */
export function useEffectiveMotion(): {
  effective: MotionPreference;
  overrideReduce: boolean;
  setOverrideReduce: (value: boolean) => void;
} {
  const [systemReduce, setSystemReduce] = useState<boolean>(
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const [overrideReduce, setOverrideReduce] = useState(false);

  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (event: MediaQueryListEvent) => setSystemReduce(event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const effective = effectiveMotion(systemReduce, overrideReduce);

  useEffect(() => {
    document.documentElement.dataset['motion'] = effective;
  }, [effective]);

  return { effective, overrideReduce, setOverrideReduce };
}
