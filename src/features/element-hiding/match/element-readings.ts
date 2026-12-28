import {
  deriveDescendantAttributeFingerprints,
  deriveFullTextFingerprint,
  normalizeTextPreview,
} from "~features/record/derivation/record-match-signal-derivation";
import { deriveTargetPresentation } from "~features/record/derivation/record-presentation-derivation";

import { createComparableText, type ComparableText } from "./comparable-text";

export type ElementReadings = ReturnType<typeof createElementReadings>;

// Remembers what matching reads from each element, so records can share one reading.
// Valid only while the page cannot change: use it synchronously and drop it after any
// DOM or CSS write. Hiding one element can change the rendered text of any other.
export function createElementReadings() {
  const texts = new Map<HTMLElement, string | undefined>();
  const comparableTextsByElement = new Map<HTMLElement, ComparableText[]>();
  const comparableTextsByValue = new Map<string, ComparableText>();
  const textFingerprints = new Map<HTMLElement, string | undefined>();
  const descendantFingerprints = new Map<Element, string[]>();
  const childTags = new Map<Element, string[]>();
  const relativeIndexes = new Map<Element, Map<Element, number>>();

  function readText(element: HTMLElement): string | undefined {
    if (texts.has(element)) return texts.get(element);
    const text = normalizeText(element.innerText || element.textContent);
    texts.set(element, text);
    return text;
  }

  function readComparableText(text: string): ComparableText {
    let comparableText = comparableTextsByValue.get(text);
    if (comparableText === undefined) {
      comparableText = createComparableText(text);
      comparableTextsByValue.set(text, comparableText);
    }
    return comparableText;
  }

  return {
    readText,
    readComparableText,
    // The label or text a record would save for this element, and its text including hidden words.
    readComparableTexts(element: HTMLElement): ComparableText[] {
      let comparableTexts = comparableTextsByElement.get(element);
      if (comparableTexts === undefined) {
        comparableTexts = [
          deriveTargetPresentation(element, readText).displayText,
          normalizeTextPreview(element.textContent),
        ]
          .filter((text) => text != null)
          .map(readComparableText);
        comparableTextsByElement.set(element, comparableTexts);
      }
      return comparableTexts;
    },
    readTextFingerprint(element: HTMLElement): string | undefined {
      if (textFingerprints.has(element)) return textFingerprints.get(element);
      const fingerprint = deriveFullTextFingerprint(readText(element) ?? null);
      textFingerprints.set(element, fingerprint);
      return fingerprint;
    },
    readDescendantAttributeFingerprints(element: Element): string[] {
      let fingerprints = descendantFingerprints.get(element);
      if (fingerprints === undefined) {
        fingerprints = deriveDescendantAttributeFingerprints(element);
        descendantFingerprints.set(element, fingerprints);
      }
      return fingerprints;
    },
    readChildTags(parent: Element): string[] {
      let tags = childTags.get(parent);
      if (tags === undefined) {
        tags = Array.from(
          new Set(Array.from(parent.children, (child) => child.tagName.toLowerCase())),
        );
        childTags.set(parent, tags);
      }
      return tags;
    },
    // Position among the parent's HTML children with the same tag.
    readRelativeIndex(element: HTMLElement): number | undefined {
      const parent = element.parentElement;
      if (parent === null) return undefined;
      let indexes = relativeIndexes.get(parent);
      if (indexes === undefined) {
        indexes = deriveRelativeIndexes(parent);
        relativeIndexes.set(parent, indexes);
      }
      return indexes.get(element);
    },
  };
}

function deriveRelativeIndexes(parent: Element): Map<Element, number> {
  const indexes = new Map<Element, number>();
  const counts = new Map<string, number>();
  for (const child of parent.children) {
    if (!(child instanceof HTMLElement)) continue;
    const index = counts.get(child.tagName) ?? 0;
    indexes.set(child, index);
    counts.set(child.tagName, index + 1);
  }
  return indexes;
}

function normalizeText(value: string | null): string | undefined {
  if (!value) return undefined;
  const v = value.replace(/\s+/g, " ").trim();
  return v.length === 0 ? undefined : v;
}
