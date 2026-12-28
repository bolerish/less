import { isPageDark, LESS_THEME_HOSTS } from "../_lib/page-theme";
import {
  getThemePreference,
  initializeThemePreference,
  subscribeThemePreference,
} from "./preference";

let hasPage = false;
let changedPageElement: Element | undefined;
const listeners = new Set<() => void>();
let startWatching: (() => void) | undefined;
let stopWatching: (() => void) | undefined;

export function isThemeDark(): boolean {
  const preference = getThemePreference();
  if (preference === "dark") return true;
  if (preference === "light") return false;
  if (preference === "page" && hasPage) return isPageDark(changedPageElement);
  return matchMedia("(prefers-color-scheme: dark)").matches;
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) startWatching?.();
  return () => {
    if (listeners.delete(listener) && listeners.size === 0) stopWatching?.();
  };
}

export async function initializeTheme(page: boolean): Promise<() => void> {
  hasPage = page;
  const disposePreference = await initializeThemePreference();
  let dark = isThemeDark();
  const notify = () => {
    const next = isThemeDark();
    if (next === dark) return;
    dark = next;
    for (const listener of listeners) listener();
  };
  const unsubscribe = subscribeThemePreference(notify);
  const media = matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener("change", notify);
  const observer = new MutationObserver((mutations) => {
    if (getThemePreference() !== "page") return;
    for (const { target } of mutations) {
      if (!(target instanceof Element) || target.closest(LESS_THEME_HOSTS)) continue;
      if (target !== document.documentElement && target !== document.body)
        changedPageElement = target;
      notify();
    }
  });
  // Watching the whole page is expensive on busy pages, so do it only while Less UI is open.
  startWatching = () => {
    dark = isThemeDark();
    if (!page) return;
    observer.observe(document.documentElement, {
      attributes: true,
      childList: true,
      subtree: true,
      attributeFilter: ["class", "style", "data-theme", "data-color-scheme"],
    });
  };
  stopWatching = () => {
    observer.disconnect();
    // Unobserved changes would make this stale; the next read must prefer what is on screen.
    changedPageElement = undefined;
  };
  if (listeners.size > 0) startWatching();
  return () => {
    startWatching = undefined;
    stopWatching = undefined;
    observer.disconnect();
    media.removeEventListener("change", notify);
    unsubscribe();
    disposePreference();
  };
}
