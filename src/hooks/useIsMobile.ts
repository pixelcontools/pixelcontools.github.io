import { useEffect, useState } from 'react';

/**
 * Phone-sized layout: a narrow window, or a touch screen whose height is
 * small (a phone held sideways). Orientation alone no longer decides it, so a
 * landscape phone gets the phone layout and a portrait tablet does not.
 */
export const MOBILE_QUERY = '(max-width: 899px), (pointer: coarse) and (max-height: 599px)';

/** Live result of a CSS media query. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);

  useEffect(() => {
    const mql = window.matchMedia(query);
    const update = () => setMatches(mql.matches);
    update();
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', update);
      return () => mql.removeEventListener('change', update);
    }
    // Safari before 14
    mql.addListener(update);
    return () => mql.removeListener(update);
  }, [query]);

  return matches;
}

/** True when the app should use its phone layout. */
export function useIsMobile(): boolean {
  return useMediaQuery(MOBILE_QUERY);
}

/**
 * True when full-screen tool panes should stack vertically: a phone layout
 * on a portrait screen. A landscape phone keeps panes side by side.
 */
export function useStackedLayout(): boolean {
  const isMobile = useIsMobile();
  const isPortrait = useMediaQuery('(orientation: portrait)');
  return isMobile && isPortrait;
}
