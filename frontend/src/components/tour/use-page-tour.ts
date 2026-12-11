import { useEffect } from 'react';
import { driver, type DriveStep } from 'driver.js';
import 'driver.js/dist/driver.css';
import { useAuthStore } from '../auth/auth.store';

const seenThisSession = new Set<string>();

function isVisible(element: Element): boolean {
  const style = getComputedStyle(element);
  return (
    element.isConnected &&
    element.getClientRects().length > 0 &&
    style.visibility !== 'hidden' &&
    style.display !== 'none' &&
    !element.closest('[hidden], [inert], [aria-hidden="true"]')
  );
}

function wasSeen(key: string): boolean {
  if (seenThisSession.has(key)) return true;
  try {
    return localStorage.getItem(key) === 'seen';
  } catch {
    return false;
  }
}

function markSeen(key: string): void {
  seenThisSession.add(key);
  try {
    localStorage.setItem(key, 'seen');
  } catch {
    // Private browsing or blocked storage: the in-memory record still works.
  }
}

export function usePageTour(
  tourId: string,
  steps: DriveStep[],
  ready: boolean,
  routeKey?: string,
): void {
  const userId = useAuthStore((state) => state.user?.id);

  useEffect(() => {
    if (!userId || !ready || (routeKey !== undefined && !routeKey)) return;
    const key = `pravah:tour:${userId}:${tourId}`;
    if (wasSeen(key)) return;

    let cancelled = false;
    let tour: ReturnType<typeof driver> | undefined;
    // Deferring also lets Strict Mode's first effect clean up without showing a tour.
    const timeout = window.setTimeout(() => {
      if (cancelled || wasSeen(key)) return;
      const availableSteps = steps.flatMap((step): DriveStep[] => {
        const element =
          typeof step.element === 'string'
            ? document.querySelector(step.element)
            : typeof step.element === 'function'
              ? step.element()
              : step.element;
        return element && isVisible(element) ? [{ ...step, element }] : [];
      });

      if (!availableSteps.length) return;
      tour = driver({
        steps: availableSteps,
        showProgress: true,
        animate: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
        onPopoverPositioned: (_popover, { index }) => {
          if (!cancelled && index === 0) markSeen(key);
        },
      });
      tour.drive();
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
      tour?.destroy();
    };
  }, [userId, tourId, steps, ready, routeKey]);
}
