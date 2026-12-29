import type { HiddenElementRecord, MatchInputs } from "../schema";
import { deriveStableClassTokens, normalizeTextPreview } from "./record-match-signal-derivation";

type SectionInput = NonNullable<MatchInputs["section"]>;
type SavedShape = Pick<NonNullable<MatchInputs["tree"]>, "targetFingerprint" | "parent">;

const HEADING_SELECTOR = "h1, h2, h3, h4, h5, h6, [role='heading']";
const DEFAULT_HEADING_LEVEL = 2;
const MIN_SECTION_ITEMS = 2;

export function deriveSectionInput(
  element: HTMLElement,
  shape: SavedShape,
  documentRef: Document,
): SectionInput | undefined {
  const heading = readSectionHeading(element);
  if (heading === undefined) return undefined;
  const index = findSections(documentRef, heading, shape).indexOf(element);
  return index < 0 ? undefined : { heading, index };
}

// A section, such as a shelf of videos, has one heading above the headings of its items. The items
// change between visits and the heading stays. A single card has no items, so it is never a section.
export function readSectionHeading(element: HTMLElement): string | undefined {
  const [first, ...items] = element.querySelectorAll(HEADING_SELECTOR);
  if (items.length < MIN_SECTION_ITEMS) return undefined;
  const level = readHeadingLevel(first);
  if (items.some((item) => readHeadingLevel(item) <= level)) return undefined;
  return normalizeTextPreview(first.textContent);
}

// Finds the element that now holds the saved section. Sections can share a heading, so the saved
// one is identified by its order among them.
export function findSavedSection(
  documentRef: Document,
  { matchInputs: { section, tree } }: HiddenElementRecord,
): HTMLElement | undefined {
  if (section === undefined || tree === undefined) return undefined;
  return findSections(documentRef, section.heading, tree)[section.index];
}

function findSections(
  documentRef: Document,
  heading: string,
  { targetFingerprint: target, parent }: SavedShape,
): HTMLElement[] {
  const sections = Array.from(documentRef.querySelectorAll<HTMLElement>(target.tagName)).filter(
    (element) =>
      hasSavedShape(element, target) &&
      (parent === null ||
        (element.parentElement !== null && hasSavedShape(element.parentElement, parent))) &&
      // Single-page sites keep earlier pages in the document.
      element.closest("[hidden]") === null &&
      readSectionHeading(element) === heading,
  );
  // A wrapper around one section reads the same heading but can hold other content too.
  return sections.filter(
    (element) => !sections.some((other) => other !== element && element.contains(other)),
  );
}

function hasSavedShape(element: HTMLElement, saved: SavedShape["targetFingerprint"]): boolean {
  if (element.tagName.toLowerCase() !== saved.tagName) return false;
  const { id } = saved.stableAttributes;
  if (id !== undefined && element.id !== id) return false;
  const classes = new Set(deriveStableClassTokens(element.className));
  return saved.stableClassTokens.every((token) => classes.has(token));
}

function readHeadingLevel(heading: Element): number {
  const level = heading.getAttribute("aria-level") ?? /^h([1-6])$/i.exec(heading.tagName)?.[1];
  return Number(level) || DEFAULT_HEADING_LEVEL;
}
