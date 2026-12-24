import { useEffect, useState } from 'react';

/** localStorage flag set once the tutorial has been finished or skipped. */
export const TUTORIAL_SEEN_KEY = 'pixelconnect_tutorial_seen';

/** Shows the tutorial (and lets App load the demo image) on a first visit. */
export function useTutorialFirstVisit() {
  const [showTutorial, setShowTutorial] = useState(false);
  const [isFirstVisit, setIsFirstVisit] = useState(false);

  useEffect(() => {
    const seen = localStorage.getItem(TUTORIAL_SEEN_KEY);
    if (!seen) {
      setIsFirstVisit(true);
      // Small delay to let the app render first
      const timer = setTimeout(() => setShowTutorial(true), 800);
      return () => clearTimeout(timer);
    }
  }, []);

  return { showTutorial, setShowTutorial, isFirstVisit };
}
