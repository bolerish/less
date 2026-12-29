import { applyRecordsHiding, restoreAllHiddenElements } from "~features/element-hiding";
import { deriveCurrentPageContext } from "~features/record/derivation/page-context-derivation";
import type { HiddenElementRecord } from "~features/record/schema";
import { portRequest, resetPort } from "~features/record/content-port";
import { hidesVisibleContent, reconcileCSSSelector } from "~features/element-hiding/preload-css";

const REAPPLY_DELAY_MS = 80;
const REAPPLY_WINDOW_MS = 8_000;

const pendingRepairs = new Set<string>();
const recordCache = new Map<string, HiddenElementRecord[]>();

let recordGeneration = 0;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;

let reapplyObserver: MutationObserver | null = null;
let reapplyStopTimer: ReturnType<typeof setTimeout> | null = null;

// Saved selectors that match nothing visible yet. Their cached CSS would hide whatever arrives there.
let waitingSelectors: string[] = [];
let arrivalTimer: ReturnType<typeof setTimeout> | null = null;

export function invalidateRecordCache(): void {
  recordGeneration++;
  recordCache.clear();
}

// Other pages of the site could hide or show items while this page was in the back/forward cache.
export async function applyStoredHidingAfterReturn(): Promise<void> {
  const previous = recordCache.get(`${window.location.pathname}\x00${window.location.search}`);
  resetPort();
  invalidateRecordCache();
  await applyStoredHiding(false, (records) => {
    const ids = new Set(records.map(({ id }) => id));
    if (previous?.every(({ id }) => ids.has(id))) return;
    // Matching hides the remaining items again in the same task, so they never appear.
    document.getElementById("__veil_preload__")?.remove();
    restoreAllHiddenElements(document);
  });
}

export async function applyStoredHiding(
  reportError = false,
  beforeApply?: (records: HiddenElementRecord[]) => void,
): Promise<void> {
  const generation = recordGeneration;
  const ctx = deriveCurrentPageContext(window);
  const cacheKey = `${ctx.path}\x00${ctx.search}`;

  try {
    const cached = recordCache.get(cacheKey);
    const response = cached
      ? { records: cached, error: undefined }
      : await portRequest<{ records?: HiddenElementRecord[]; error?: string }>({
          type: "GET_RECORDS_FOR_PAGE",
          origin: ctx.origin,
          path: ctx.path,
          search: ctx.search,
        });
    if (response.error || !response.records) throw new Error(response.error ?? "Missing records");
    if (
      generation !== recordGeneration ||
      window.location.pathname !== ctx.path ||
      window.location.search !== ctx.search
    )
      return;
    recordCache.set(cacheKey, response.records);
    beforeApply?.(response.records);

    const matchedIds = new Set<string>();
    applyRecordsHiding(document, response.records, (record, el) => {
      matchedIds.add(record.id);
      const key = `${generation}:${record.id}`;
      if (!el.isConnected || pendingRepairs.has(key)) return;
      pendingRepairs.add(key);
      void reconcileCSSSelector(record, el)
        .then((selector) => {
          if (
            generation !== recordGeneration ||
            window.location.pathname !== ctx.path ||
            window.location.search !== ctx.search
          )
            return;
          if (selector) {
            record.cssSelector = selector;
            if (!record.matchPlan.includes("CSS_SELECTOR"))
              record.matchPlan.unshift("CSS_SELECTOR");
          } else {
            delete record.cssSelector;
            record.matchPlan = record.matchPlan.filter((strategy) => strategy !== "CSS_SELECTOR");
          }
        })
        .catch((error) => console.warn("[Less] selector repair failed", error))
        .finally(() => pendingRepairs.delete(key));
    });
    waitingSelectors = response.records.flatMap(({ id, cssSelector }) =>
      cssSelector && !matchedIds.has(id) && !hidesVisibleContent(cssSelector) ? [cssSelector] : [],
    );
  } catch (error) {
    if (reportError) throw error;
    console.warn("[Less] could not apply saved hiding", error);
  }
}

export function watchAndReapplyHiding(): void {
  if (reapplyObserver) return;

  reapplyObserver = new MutationObserver(() => {
    if (reapplyStopTimer !== null) {
      if (debounceTimer !== null) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => void applyStoredHiding(), REAPPLY_DELAY_MS);
    }
    // Not reset by further changes, so a page that never stops changing is still checked.
    if (waitingSelectors.length > 0)
      arrivalTimer ??= setTimeout(() => void checkArrivals(), REAPPLY_DELAY_MS);
  });

  reapplyObserver.observe(document.documentElement, { childList: true, subtree: true });
  reapplyStopTimer = setTimeout(() => {
    reapplyStopTimer = null;
    if (waitingSelectors.length === 0) stopReapplyWatcher();
  }, REAPPLY_WINDOW_MS);
}

async function checkArrivals(): Promise<void> {
  arrivalTimer = null;
  if (!waitingSelectors.some(hidesVisibleContent)) return;
  const observer = reapplyObserver;
  await applyStoredHiding();
  const isSettled = reapplyStopTimer === null && waitingSelectors.length === 0;
  if (isSettled && reapplyObserver === observer) stopReapplyWatcher();
}

export function stopReapplyWatcher(): void {
  if (debounceTimer !== null) clearTimeout(debounceTimer);
  debounceTimer = null;
  if (arrivalTimer !== null) clearTimeout(arrivalTimer);
  arrivalTimer = null;
  waitingSelectors = [];
  reapplyObserver?.disconnect();
  reapplyObserver = null;
  if (reapplyStopTimer !== null) {
    clearTimeout(reapplyStopTimer);
    reapplyStopTimer = null;
  }
}

export function setupNavigationListener(onNavigate: () => void): void {
  let currentURL = window.location.href;
  const handleNavigation = () => {
    const nextURL = window.location.href;
    if (nextURL === currentURL) return;
    currentURL = nextURL;
    onNavigate();
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const nav = (window as any).navigation as EventTarget | undefined;
  if (nav) {
    nav.addEventListener("currententrychange", handleNavigation);
    return;
  }

  const origPush = history.pushState.bind(history);
  const origReplace = history.replaceState.bind(history);
  history.pushState = function (...args: Parameters<typeof history.pushState>) {
    origPush(...args);
    handleNavigation();
  };
  history.replaceState = function (...args: Parameters<typeof history.replaceState>) {
    origReplace(...args);
    handleNavigation();
  };
  window.addEventListener("popstate", handleNavigation);
}
