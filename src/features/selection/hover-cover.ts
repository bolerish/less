import { SHIELD_ATTR } from "~features/selection/iframe-shield";
import { setContentHostStyles } from "~shared/lib/content-host";

// A hand holding the pointer still drifts by a few pixels.
const POINTER_REST_DISTANCE = 8;

let cover: { element: HTMLDivElement; x: number; y: number } | null = null;

/**
 * After an item is hidden, the next item moves under the resting pointer. The page then plays its
 * hover effect in the same place, which looks like a remnant of the hidden item. The cover keeps
 * the pointer away from the page until it really moves.
 */
export function coverPageHover(x: number, y: number): void {
  uncoverPageHover();
  const element = document.createElement("div");
  element.setAttribute(SHIELD_ATTR, "true");
  element.setAttribute("aria-hidden", "true");
  setContentHostStyles(element, {
    all: "initial",
    position: "fixed",
    inset: "0",
    // Below the selection toolbar, so that its buttons keep working.
    zIndex: "2147483646",
    pointerEvents: "auto",
  });
  document.documentElement.appendChild(element);
  cover = { element, x, y };
}

export function uncoverPageHover(): void {
  cover?.element.remove();
  cover = null;
}

/** Whether the page is still covered after the pointer moved to this point. */
export function isPageHoverCovered(x: number, y: number): boolean {
  if (!cover) return false;
  if (Math.hypot(x - cover.x, y - cover.y) < POINTER_REST_DISTANCE) return true;
  uncoverPageHover();
  return false;
}
