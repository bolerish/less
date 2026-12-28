import { hasTimeWords, removeTimeWords } from "./relative-time-words";

const MIN_COMPARABLE_LETTERS = 8;
const MIN_TEXT_SIMILARITY = 0.5;

export type ComparableText = ReturnType<typeof createComparableText>;

// One text is compared with many others, so each derived form is prepared once, when first needed.
export function createComparableText(text: string) {
  // Counters, dates and prices change between visits, so only letters are compared.
  const letters = text.toLowerCase().replace(/[^\p{L}]/gu, "");
  const compact = removeSpaces(text);
  let triples: Map<string, number> | undefined;
  let lastingText: string | null | undefined;

  return {
    letters,
    compact,
    tripleCount: Math.max(0, letters.length - 2),
    getTriples: () => (triples ??= countTriples(letters)),
    // What is left without "2 hours ago", or null when the text names no relative time.
    getLastingText: () => {
      if (lastingText === undefined)
        lastingText = hasTimeWords(text) ? removeSpaces(removeTimeWords(text)) : null;
      return lastingText;
    },
  };
}

export function isSimilarText(text: ComparableText, savedText: ComparableText): boolean {
  if (text.compact === savedText.compact) return true;
  // "4h ago" and "28" differ from their neighbors only in the digits.
  if (savedText.letters.length < MIN_COMPARABLE_LETTERS) return false;
  if (text.letters === savedText.letters) return true;

  // Dice coefficient over letter triples: 1 for equal texts, 0 for texts that share no triple.
  const needed = (MIN_TEXT_SIMILARITY * (text.tripleCount + savedText.tripleCount)) / 2;
  if (Math.min(text.tripleCount, savedText.tripleCount) < needed) return false;
  const triples = text.getTriples();
  let shared = 0;
  let remaining = savedText.tripleCount;
  for (const [triple, count] of savedText.getTriples()) {
    shared += Math.min(count, triples.get(triple) ?? 0);
    remaining -= count;
    if (shared >= needed) return true;
    if (shared + remaining < needed) return false;
  }
  return false;
}

// "2 hours ago Florida" and "yesterday Florida" are one label read on two days.
export function isSameTextAtNewTime(text: ComparableText, savedText: ComparableText): boolean {
  const savedLastingText = savedText.getLastingText();
  if (!savedLastingText) return false;
  return (text.getLastingText() ?? text.compact) === savedLastingText;
}

function countTriples(letters: string): Map<string, number> {
  const triples = new Map<string, number>();
  for (let i = 0; i + 3 <= letters.length; i++) {
    const triple = letters.slice(i, i + 3);
    triples.set(triple, (triples.get(triple) ?? 0) + 1);
  }
  return triples;
}

function removeSpaces(text: string): string {
  return text.toLowerCase().replace(/\s/g, "");
}
