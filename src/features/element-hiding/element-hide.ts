import {
  HIDDEN_ELEMENT_ATTRIBUTE,
  HIDDEN_INLINE_STYLE_ATTRIBUTE,
  isHiddenElement,
  isHideExcludedElement,
} from "./hide-policy";
import { isMotionReduced } from "~shared/motion/preference";
import { preservePageScrollbar, releasePageScrollbar } from "~shared/lib/page-scroll";
export { releasePageScrollbar } from "~shared/lib/page-scroll";

const pendingAnimations = new WeakMap<HTMLElement, () => void>();
const ADDED_INERT_ATTRIBUTE = "data-veil-inert-added";

export function finishHiddenElementAnimation(element: HTMLElement): void {
  pendingAnimations.get(element)?.();
}

export function applyHiddenElement(element: HTMLElement, animated = false): void {
  if (isHideExcludedElement(element) || isHiddenElement(element)) return;
  preservePageScrollbar(element.ownerDocument);

  const inlineStyle = element.getAttribute("style");
  if (inlineStyle !== null) {
    element.setAttribute(HIDDEN_INLINE_STYLE_ATTRIBUTE, inlineStyle);
  }
  element.setAttribute(HIDDEN_ELEMENT_ATTRIBUTE, "true");
  // Keep fading and visually previewed hidden controls out of focus and accessibility navigation.
  if (!element.hasAttribute("inert")) {
    element.setAttribute(ADDED_INERT_ATTRIBUTE, "true");
    element.inert = true;
  }
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && element.contains(focused)) focused.blur();

  if (animated && !isMotionReduced()) {
    element.style.setProperty("will-change", "opacity", "important");
    element.style.setProperty("opacity", "1", "important");

    let timer: ReturnType<typeof setTimeout> | undefined;
    const finalize = (): void => {
      pendingAnimations.delete(element);
      clearTimeout(timer);
      element.removeEventListener("transitionend", onEnd);
      if (!isHiddenElement(element)) return;
      element.style.removeProperty("transition");
      element.style.removeProperty("opacity");
      element.style.removeProperty("will-change");
      element.style.setProperty("display", "none", "important");
    };
    const onEnd = (event: TransitionEvent): void => {
      if (event.target === element && event.propertyName === "opacity") finalize();
    };
    pendingAnimations.set(element, finalize);
    // Double rAF lets the initial opacity paint before the fade starts.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (pendingAnimations.get(element) !== finalize) return;
        // Fade most of the item in the first frames, so that no faint copy of it lingers.
        element.style.setProperty(
          "transition",
          "opacity 0.12s cubic-bezier(0, 0, 0.2, 1)",
          "important",
        );
        element.style.setProperty("opacity", "0", "important");
        timer = setTimeout(finalize, 200);
        element.addEventListener("transitionend", onEnd);
      });
    });
  } else {
    element.style.setProperty("display", "none", "important");
  }
}

export function restoreHiddenElement(element: HTMLElement): void {
  if (!isHiddenElement(element)) return;

  finishHiddenElementAnimation(element);
  const inlineStyle = element.getAttribute(HIDDEN_INLINE_STYLE_ATTRIBUTE);
  if (inlineStyle !== null) {
    element.setAttribute("style", inlineStyle);
    element.removeAttribute(HIDDEN_INLINE_STYLE_ATTRIBUTE);
  } else {
    element.style.removeProperty("display");
    element.style.removeProperty("visibility");
    element.style.removeProperty("opacity");
    element.style.removeProperty("transition");
    element.style.removeProperty("will-change");
    if (element.getAttribute("style") === "") element.removeAttribute("style");
  }
  element.removeAttribute(HIDDEN_ELEMENT_ATTRIBUTE);
  if (element.hasAttribute(ADDED_INERT_ATTRIBUTE)) {
    element.removeAttribute("inert");
    element.removeAttribute(ADDED_INERT_ATTRIBUTE);
  }
  if (!element.ownerDocument.querySelector(`[${HIDDEN_ELEMENT_ATTRIBUTE}="true"]`))
    releasePageScrollbar(element.ownerDocument);
}

export function restoreAllHiddenElements(documentRef: Document): void {
  documentRef
    .querySelectorAll<HTMLElement>(`[${HIDDEN_ELEMENT_ATTRIBUTE}="true"]`)
    .forEach(restoreHiddenElement);
  releasePageScrollbar(documentRef);
}
