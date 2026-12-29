import { applyRecordsHiding, restoreAllHiddenElements } from "~features/element-hiding";
import { deriveCurrentPageContext } from "~features/record/derivation/page-context-derivation";
import type { HiddenElementRecord } from "~features/record/schema";
import { portRequest, resetPort } from "~features/record/content-port";
import { hidesVisibleContent, reconcileCSSSelector } from "~features/element-hiding/preload-css";

const REAPPLY_DELAY_MS = 80;
const REAPPLY_WINDOW_MS = 8_000;
// Pause between matching runs on a page that keeps changing, as a multiple of what the last run took.
const REST_PER_RUN = 10;
const LATE_REST_PER_RUN = 100;
const LATE_REAPPLY_DELAY_MS = 500;
// A longer run would be felt as a freeze. Large pages and slow devices skip late runs.
const LATE_RUN_LIMIT_MS = 100;

const pendingRepairs = new Set<string>();
const recordCache = new Map<string, HiddenElementRecord[]>();

let recordGeneration = 0;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let firstChangeAt: number | null = null;
let lastRunMs = 0;
let lastRunElementCount = 0;
let isRecordListEmpty = false;
let unmatchedCount = 0;
const matchedIds = new Set<string>();

let reapplyObserver: MutationObserver | null = null;
let reapplyStopTimer: ReturnType<typeof setTimeout> | null = null;

// Saved selectors that match nothing visible yet. Their cached CSS would hide whatever arrives there.
let waitingSelectors: string[] = [];
let arrivalTimer: ReturnType<typeof setTimeout> | null = null;

export function invalidateRecordCache(): void {
  recordGeneration++;
  recordCache.clear();
  isRecordListEmpty = false;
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

    const startedAt = performance.now();
    isRecordListEmpty = response.records.length === 0;
    // Later runs only look for the items that are still missing.
    const isLate = reapplyObserver !== null && reapplyStopTimer === null;
    if (!isLate) matchedIds.clear();
    const records = response.records.filter(({ id }) => !matchedIds.has(id));
    applyRecordsHiding(document, records, (record, el) => {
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
    unmatchedCount = records.filter(({ id }) => !matchedIds.has(id)).length;
    waitingSelectors = records.flatMap(({ id, cssSelector }) =>
      cssSelector && !matchedIds.has(id) && !hidesVisibleContent(cssSelector) ? [cssSelector] : [],
    );
    lastRunMs = performance.now() - startedAt;
    lastRunElementCount = countElements();
  } catch (error) {
    if (reportError) throw error;
    console.warn("[Less] could not apply saved hiding", error);
  }
}

export function watchAndReapplyHiding(): void {
  if (reapplyObserver) return;

  reapplyObserver = new MutationObserver(() => {
    if (isRecordListEmpty) return;
    if (reapplyStopTimer !== null) scheduleReapply();
    else if (unmatchedCount > 0) scheduleLateReapply();
    // Not reset by further changes, so a page that never stops changing is still checked.
    if (waitingSelectors.length > 0)
      arrivalTimer ??= setTimeout(() => void checkArrivals(), REAPPLY_DELAY_MS);
  });

  reapplyObserver.observe(document.documentElement, { childList: true, subtree: true });
  reapplyStopTimer = setTimeout(() => {
    reapplyStopTimer = null;
    if (unmatchedCount === 0) stopReapplyWatcher();
  }, REAPPLY_WINDOW_MS);
}

// Waits for a quiet moment, but not forever: some pages never stop changing.
function scheduleReapply(): void {
  const now = performance.now();
  firstChangeAt ??= now;
  const deadline = firstChangeAt + Math.max(REAPPLY_DELAY_MS, lastRunMs * REST_PER_RUN);
  if (debounceTimer !== null) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(
    () => void reapply(),
    Math.max(0, Math.min(REAPPLY_DELAY_MS, deadline - now)),
  );
}

// A saved item can still arrive, and only matching can find it once its selector is out of date.
function scheduleLateReapply(): void {
  debounceTimer ??= setTimeout(
    () => void reapplyLate(),
    Math.max(LATE_REAPPLY_DELAY_MS, lastRunMs * LATE_REST_PER_RUN),
  );
}

async function reapplyLate(): Promise<void> {
  debounceTimer = null;
  // An endless feed can grow a lot since the last run, and matching reads all of it.
  const expectedMs = lastRunMs * (countElements() / lastRunElementCount);
  if (expectedMs <= LATE_RUN_LIMIT_MS) await reapply();
}

const countElements = (): number => document.getElementsByTagName("*").length;

async function checkArrivals(): Promise<void> {
  arrivalTimer = null;
  if (waitingSelectors.some(hidesVisibleContent)) await reapply();
}

async function reapply(): Promise<void> {
  if (debounceTimer !== null) clearTimeout(debounceTimer);
  debounceTimer = null;
  firstChangeAt = null;
  const observer = reapplyObserver;
  await applyStoredHiding();
  const isSettled = reapplyStopTimer === null && unmatchedCount === 0;
  if (isSettled && reapplyObserver === observer) stopReapplyWatcher();
}

export function stopReapplyWatcher(): void {
  if (debounceTimer !== null) clearTimeout(debounceTimer);
  debounceTimer = null;
  if (arrivalTimer !== null) clearTimeout(arrivalTimer);
  arrivalTimer = null;
  firstChangeAt = null;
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
