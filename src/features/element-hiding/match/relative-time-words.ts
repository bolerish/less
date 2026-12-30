const UNITS = ["second", "minute", "hour", "day", "week", "month", "year"] as const;
const STYLES = ["long", "short", "narrow"] as const;

const patterns = new Map<string, RegExp>();

export const hasTimeWords = (text: string): boolean => text.search(getTimePattern()) >= 0;

// Removes "2 hours ago", "3시간 전" or "yesterday", with the number that belongs to it.
export const removeTimeWords = (text: string): string => text.replace(getTimePattern(), " ");

function getTimePattern(): RegExp {
  const pageLanguage = document.documentElement.lang;
  let pattern = patterns.get(pageLanguage);
  if (pattern === undefined) {
    // Many sites keep English time labels whatever language the page declares.
    const words = new Set([...deriveTimeWords("en"), ...deriveTimeWords(pageLanguage)]);
    const alternatives = [...words].sort((a, b) => b.length - a.length).join("|");
    pattern = new RegExp(`(?:\\d+\\s*|(?<!\\p{L}))(?:${alternatives})(?!\\p{L})\\.?`, "giu");
    patterns.set(pageLanguage, pattern);
  }
  return pattern;
}

// The browser knows how each language says "ago", so no word list has to be kept here.
function deriveTimeWords(language: string): string[] {
  try {
    return STYLES.flatMap((style) => {
      const counted = new Intl.RelativeTimeFormat(language, { style });
      const named = new Intl.RelativeTimeFormat(language, { style, numeric: "auto" });
      const phrases = [
        ...UNITS.flatMap((unit) => [-1, -2, -5].map((value) => counted.format(value, unit))),
        named.format(0, "second"),
        named.format(0, "day"),
        named.format(-1, "day"),
      ];
      return phrases.flatMap((phrase) => phrase.toLowerCase().match(/\p{L}+/gu) ?? []);
    });
  } catch {
    // The page declares no valid language.
    return [];
  }
}
