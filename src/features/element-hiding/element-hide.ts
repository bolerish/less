import {
  HIDDEN_ELEMENT_ATTRIBUTE,
  HIDDEN_INLINE_STYLE_ATTRIBUTE,
  isHiddenElement,
  isHideExcludedElement,
} from "./hide-policy";
import { preservePageScrollbar, releasePageScrollbar } from "~shared/lib/page-scroll";
export { releasePageScrollbar } from "~shared/lib/page-scroll";

const ADDED_INERT_ATTRIBUTE = "data-veil-inert-added";

export function applyHiddenElement(element: HTMLElement): void {
  if (isHideExcludedElement(element) || isHiddenElement(element)) return;
  preservePageScrollbar(element.ownerDocument);

  const inlineStyle = element.getAttribute("style");
  if (inlineStyle !== null) {
    element.setAttribute(HIDDEN_INLINE_STYLE_ATTRIBUTE, inlineStyle);
  }
  element.setAttribute(HIDDEN_ELEMENT_ATTRIBUTE, "true");
  // Keep visually previewed hidden controls out of focus and accessibility navigation.
  if (!element.hasAttribute("inert")) {
    element.setAttribute(ADDED_INERT_ATTRIBUTE, "true");
    element.inert = true;
  }
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && element.contains(focused)) focused.blur();

  element.style.setProperty("display", "none", "important");
}

export function restoreHiddenElement(element: HTMLElement): void {
  if (!isHiddenElement(element)) return;

  const inlineStyle = element.getAttribute(HIDDEN_INLINE_STYLE_ATTRIBUTE);
  if (inlineStyle !== null) {
    element.setAttribute("style", inlineStyle);
    element.removeAttribute(HIDDEN_INLINE_STYLE_ATTRIBUTE);
  } else {
    element.style.removeProperty("display");
    element.style.removeProperty("visibility");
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
