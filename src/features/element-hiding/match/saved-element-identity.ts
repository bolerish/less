import type { HiddenElementRecord } from "~features/record/schema";
import { deriveClassTokens } from "~features/record/derivation/record-match-signal-derivation";

import type { ElementReadings } from "./element-readings";
import { hasTimeWords, removeTimeWords } from "./relative-time-words";

const MIN_COMPARABLE_LETTERS = 8;
const MIN_DISTINCTIVE_LETTERS = 24;
const MIN_TEXT_SIMILARITY = 0.5;
const MEDIA_SELECTOR = "img, picture, video, audio, canvas, svg, iframe, object, embed";

// Similar surroundings are shared by every card in a list, so they never prove which card this is.
// The element's own text or an attribute that was unique on the page when it was saved does.
export function isSavedElement(
  element: HTMLElement,
  record: HiddenElementRecord,
  readings: ElementReadings,
): boolean {
  if (hasSavedUniqueAttribute(element, record)) return true;
  const savedText = getIdentifyingText(record);
  if (savedText !== null) {
    if (
      isTimeLabel(savedText) &&
      isTimeLabel(element.textContent ?? "") &&
      // The label says nothing about its item, so a headline or similar text beside it must.
      hasDistinctiveNeighbor(element, record) &&
      hasSavedDistinctiveNeighbor(element, record, readings) &&
      isBetweenSavedNeighbors(element, record, readings)
    )
      return true;
    if (!hasSavedText(element, savedText, readings)) return false;
    // Many items on a page can say "Share" or "0:57", so the item it belongs to must match too.
    return isDistinctiveText(savedText) || hasSavedDistinctiveNeighbor(element, record, readings);
  }
  // Icons and empty boxes carry no identity. Accept one only where nothing around it changed.
  return isUnlabeledLikeSaved(element, record) && hasSavedSurroundings(element, record, readings);
}

// Finds an item that the site has put inside a new wrapper, one level deeper than it was saved.
export function isSavedElementInWrapper(
  element: HTMLElement,
  wrapper: HTMLElement,
  record: HiddenElementRecord,
  readings: ElementReadings,
): boolean {
  const savedText = getIdentifyingText(record);
  return (
    savedText !== null &&
    hasSavedText(element, savedText, readings) &&
    // Menus repeat a link for small screens, often one level deeper and beside the same neighbor.
    isBetweenSavedNeighbors(wrapper, record, readings, 2)
  );
}

// A positional selector names a place, and whatever moved into that place also matches it.
export function isPositionalSelector(selector: string): boolean {
  return selector.includes(":nth-of-type(") || selector.includes(" > ");
}

export function isSavedElementInPlace(
  element: HTMLElement,
  record: HiddenElementRecord,
  readings: ElementReadings,
): boolean {
  // An ad place stays hidden while the ad inside it changes.
  if (getIdentifyingText(record) === null) return isUnlabeledLikeSaved(element, record);
  return isSavedElement(element, record, readings);
}

export function hasVisibleContent(element: HTMLElement): boolean {
  return (
    Boolean(element.textContent?.trim()) ||
    element.matches(MEDIA_SELECTOR) ||
    element.querySelector(MEDIA_SELECTOR) !== null
  );
}

// An embedded frame is labeled with its host, which every ad from one network shares.
function getIdentifyingText({ target }: HiddenElementRecord): string | null {
  const isEmbedded = target.contentKind === "external" || target.tagName === "iframe";
  return isEmbedded ? null : target.displayText;
}

function hasSavedUniqueAttribute(element: HTMLElement, record: HiddenElementRecord): boolean {
  const { uniqueAttribute, treeAnchor } = record.matchInputs;
  if (
    uniqueAttribute !== undefined &&
    element.getAttribute(uniqueAttribute.attributeName) === uniqueAttribute.attributeValue
  )
    return true;
  return (treeAnchor?.anchors ?? []).some(({ relation, uniqueAttribute: inner }) => {
    if (inner === null || (relation !== "child" && relation !== "descendant")) return false;
    return (
      element.querySelector(`[${inner.attributeName}="${CSS.escape(inner.attributeValue)}"]`) !==
      null
    );
  });
}

function hasSavedText(element: Element, savedText: string, readings: ElementReadings): boolean {
  if (!(element instanceof HTMLElement)) return false;
  const texts = readings.readComparableTexts(element);
  if (texts.some((text) => isSimilarText(text, savedText) || isSameTextAtNewTime(text, savedText)))
    return true;
  // Preload CSS may already hide the element. Its text then includes words that were never visible.
  const isRendered = element.getClientRects().length > 0;
  return !isRendered && hasWordsInOrder(element.textContent ?? "", savedText);
}

function hasWordsInOrder(text: string, savedText: string): boolean {
  const words = splitWords(text);
  const savedWords = splitWords(savedText);
  // Counters and times change, so they are required only where the text holds nothing else.
  const lastingWords = splitWords(removeTimeWords(savedText)).filter((word) => /\p{L}/u.test(word));
  let position = 0;
  return (lastingWords.length > 0 ? lastingWords : savedWords).every(
    (word) => (position = words.indexOf(word, position) + 1) > 0,
  );
}

const splitWords = (text: string): string[] => text.toLowerCase().trim().split(/\s+/);

// "2 hours ago Florida" and "yesterday Florida" are one label read on two days.
function isSameTextAtNewTime(text: string, savedText: string): boolean {
  if (!hasTimeWords(savedText)) return false;
  const lastingText = removeSpaces(removeTimeWords(savedText));
  return lastingText !== "" && removeSpaces(removeTimeWords(text)) === lastingText;
}

const isTimeLabel = (text: string): boolean =>
  hasTimeWords(text) && removeTimeWords(text).trim() === "";

const isDistinctiveText = (text: string): boolean =>
  keepLetters(text).length >= MIN_DISTINCTIVE_LETTERS;

function isSimilarText(text: string, savedText: string): boolean {
  const letters = keepLetters(text);
  const savedLetters = keepLetters(savedText);
  // "4h ago" and "28" differ from their neighbors only in the digits.
  if (savedLetters.length < MIN_COMPARABLE_LETTERS)
    return removeSpaces(text) === removeSpaces(savedText);
  return computeSimilarity(letters, savedLetters) >= MIN_TEXT_SIMILARITY;
}

// Counters, dates and prices change between visits, so only letters are compared.
const keepLetters = (text: string): string => text.toLowerCase().replace(/[^\p{L}]/gu, "");
const removeSpaces = (text: string): string => text.toLowerCase().replace(/\s/g, "");

// Dice coefficient over letter triples: 1 for equal texts, 0 for texts that share no triple.
function computeSimilarity(a: string, b: string): number {
  const triples = splitTriples(a);
  const savedTriples = splitTriples(b);
  const remaining = new Map<string, number>();
  for (const triple of triples) remaining.set(triple, (remaining.get(triple) ?? 0) + 1);

  let shared = 0;
  for (const triple of savedTriples) {
    const count = remaining.get(triple) ?? 0;
    if (count === 0) continue;
    remaining.set(triple, count - 1);
    shared++;
  }
  return (2 * shared) / (triples.length + savedTriples.length);
}

const splitTriples = (text: string): string[] =>
  Array.from({ length: Math.max(0, text.length - 2) }, (_, i) => text.slice(i, i + 3));

function isUnlabeledLikeSaved(element: HTMLElement, record: HiddenElementRecord): boolean {
  const savedClasses = record.matchInputs.tree?.targetFingerprint.classTokens ?? [];
  if (savedClasses.length === 0) return !element.textContent?.trim();
  const classes = new Set(deriveClassTokens(element.className));
  return savedClasses.some((token) => classes.has(token));
}

function hasSavedSurroundings(
  element: HTMLElement,
  record: HiddenElementRecord,
  readings: ElementReadings,
): boolean {
  const tree = record.matchInputs.tree;
  if (tree === undefined || tree.outerSiblingContexts.length === 0) return false;
  const sameTagSiblings = Array.from(element.parentElement?.children ?? []).filter(
    (child) => child.tagName === element.tagName,
  );
  if (sameTagSiblings.indexOf(element) !== tree.relativeIndex) return false;
  return pairSavedNeighbors(element, record).every((pair) => isSameNeighbor(pair, readings));
}

function hasSavedDistinctiveNeighbor(
  element: HTMLElement,
  record: HiddenElementRecord,
  readings: ElementReadings,
): boolean {
  const pairs = pairSavedNeighbors(element, record).filter((pair) =>
    isDistinctiveText(pair.savedText),
  );
  // Farther neighbors belong to other items. The nearest ones describe the item around the target.
  const nearestDepth = Math.min(...pairs.map((pair) => pair.depth));
  const nearestPairs = pairs.filter((pair) => pair.depth === nearestDepth);
  return nearestPairs.length === 0 || nearestPairs.some((pair) => isSameNeighbor(pair, readings));
}

// Stronger than one familiar neighbor: every text beside the item is the saved one, and so are the
// texts beside its parents up to the given number of levels.
function isBetweenSavedNeighbors(
  element: HTMLElement,
  record: HiddenElementRecord,
  readings: ElementReadings,
  levels = 1,
): boolean {
  const pairs = pairSavedNeighbors(element, record);
  const depths = Array.from(new Set(pairs.map((pair) => pair.depth)));
  const nearestDepths = new Set(depths.slice(0, levels));
  return (
    pairs.length > 0 &&
    pairs
      .filter((pair) => nearestDepths.has(pair.depth))
      .every((pair) => isSameNeighbor(pair, readings))
  );
}

const hasDistinctiveNeighbor = (element: HTMLElement, record: HiddenElementRecord): boolean =>
  pairSavedNeighbors(element, record).some((pair) => isDistinctiveText(pair.savedText));

type NeighborPair = { depth: number; current: Element | null; savedText: string };

const isSameNeighbor = ({ current, savedText }: NeighborPair, readings: ElementReadings): boolean =>
  current !== null && hasSavedText(current, savedText, readings);

function pairSavedNeighbors(element: HTMLElement, record: HiddenElementRecord): NeighborPair[] {
  const contexts = record.matchInputs.tree?.outerSiblingContexts ?? [];
  return contexts.flatMap(({ ancestorDepth: depth, previousSibling, nextSibling }) => {
    let ancestor: Element | null = element;
    for (let i = 0; i < depth; i++) ancestor = ancestor?.parentElement ?? null;
    return [
      {
        depth,
        current: ancestor?.previousElementSibling ?? null,
        savedText: previousSibling?.text,
      },
      { depth, current: ancestor?.nextElementSibling ?? null, savedText: nextSibling?.text },
    ].filter((pair): pair is NeighborPair => pair.savedText != null);
  });
}
