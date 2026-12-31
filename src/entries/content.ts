import { restoreAllHiddenElements } from "~features/element-hiding";
import { releasePageScrollbar } from "~features/element-hiding/element-hide";
import { getSiteHidingEnabled } from "~features/hiding-preference";
import type { ContentScriptContext } from "wxt/utils/content-script-context";
import {
  applyStoredHiding,
  applyStoredHidingAfterReturn,
  invalidateRecordCache,
  setupNavigationListener,
  stopReapplyWatcher,
  watchAndReapplyHiding,
} from "~features/element-hiding/watcher";

const HIDING_KEY_PREFIX = "veil:hiding-enabled:";
let hidingEnabled = false;
// Import only types from the UI here: a static import would run it on every page again.
type ContentUI = typeof import("~features/content-ui");
let ui: ContentUI | undefined;
let panel: ReturnType<ContentUI["createPagePanel"]> | undefined;
let preview: ReturnType<ContentUI["createHiddenItemPreview"]> | undefined;
let contentContext: ContentScriptContext;

export default defineContentScript({
  matches: ["*://*/*"],
  runAt: "document_start",
  cssInjectionMode: "ui",
  // postMessage records its call site, which makes V8 parse this whole bundle a second time.
  // Only content scripts built by older WXT versions listened for this message.
  noScriptStartedPostMessage: true,
  main(ctx) {
    void bootstrap(ctx);
  },
});

async function bootstrap(ctx: ContentScriptContext): Promise<void> {
  contentContext = ctx;
  const origin = window.location.origin;
  const hidingKey = `${HIDING_KEY_PREFIX}${encodeURIComponent(origin)}`;

  ctx.onInvalidated(() => {
    releasePageScrollbar(document);
    stopReapplyWatcher();
    invalidateRecordCache();
    ui?.stopSelectionMode();
  });
  const domReady = new Promise<void>((resolve) => {
    if (document.readyState !== "loading") resolve();
    else ctx.addEventListener(document, "DOMContentLoaded", () => resolve(), { once: true });
  });
  const pending = new Map<string, () => void>();
  let selectionHold: object | undefined;
  const releaseSelectionHold = () => {
    selectionHold = undefined;
  };
  ctx.addEventListener(window, "keyup", releaseSelectionHold, { capture: true });
  ctx.addEventListener(window, "blur", releaseSelectionHold);
  let pageGeneration = 0;
  function cancelPending(): void {
    releaseSelectionHold();
    pageGeneration++;
    for (const cancel of pending.values()) cancel();
  }
  ctx.onInvalidated(cancelPending);
  let preferenceRevision = 0;
  let preferencePromise: Promise<void> | undefined;
  function initializeHiding(): Promise<void> {
    preferencePromise ??= getSiteHidingEnabled(origin)
      .then((enabled) => {
        if (!ctx.isInvalid && preferenceRevision === 0) hidingEnabled = enabled;
        if (ctx.isInvalid) return;
        if (!hidingEnabled) document.getElementById("__veil_preload__")?.remove();
        else {
          void applyStoredHiding().then(() => {
            if (!ctx.isInvalid && hidingEnabled) watchAndReapplyHiding();
          });
        }
      })
      .catch((error) => {
        preferencePromise = undefined;
        throw error;
      });
    return preferencePromise;
  }
  let panelReady: Promise<void> | undefined;
  function preparePanel(): Promise<void> {
    if (panel) return Promise.resolve();
    panelReady ??= (async () => {
      await domReady;
      if (ctx.isInvalid) return;
      const loadedUI = (ui ??= await import("~features/content-ui"));
      preview ??= loadedUI.createHiddenItemPreview();
      const disposers: (() => void)[] = [];
      try {
        for (const initialize of [
          loadedUI.initializeLocale,
          () => loadedUI.initializeTheme(true),
          loadedUI.initializeMotionPreference,
        ]) {
          // eslint-disable-next-line no-await-in-loop -- Stop and dispose before starting another initializer after invalidation.
          disposers.push(await initialize());
          if (ctx.isInvalid) return;
        }
        await loadedUI.loadContentStyles();
        await initializeHiding();
        if (ctx.isInvalid) return;
        panel = loadedUI.createPagePanel(() => {
          if (!hidingEnabled) throw new Error("Hiding is paused for this site.");
          loadedUI.startSelectionMode();
        }, preview);
        disposers.push(
          loadedUI.subscribeSelection((active) => {
            if (active && panel?.isOpen) panel.close();
            if (!active) panel?.selectionEnded();
          }),
        );
        ctx.onInvalidated(() => {
          for (const dispose of disposers) dispose();
          panel?.close(false);
        });
      } finally {
        if (!panel) for (const dispose of disposers) dispose();
      }
    })().catch((error) => {
      panelReady = undefined;
      throw error;
    });
    return panelReady;
  }

  setupNavigationListener(() => {
    cancelPending();
    void domReady.then(() => {
      if (!ctx.isInvalid) onSpaNavigation();
    });
  });
  void domReady.then(() => {
    if (!ctx.isInvalid)
      ctx.addEventListener(
        document,
        "keydown",
        (event) => handleGlobalKeyDown(event, preparePanel),
        { capture: true },
      );
  });

  const onPreferenceChanged: Parameters<typeof browser.storage.onChanged.addListener>[0] = (
    changes,
    area,
  ) => {
    if (area !== "local" || !(hidingKey in changes)) return;
    preferenceRevision++;
    preview?.clear();
    hidingEnabled = changes[hidingKey].newValue !== false;
    if (hidingEnabled) {
      void domReady
        .then(() => {
          if (!ctx.isInvalid && hidingEnabled) return applyStoredHiding();
        })
        .then(() => {
          if (hidingEnabled && !ctx.isInvalid) watchAndReapplyHiding();
        });
    } else {
      ui?.stopSelectionMode();
      stopReapplyWatcher();
      invalidateRecordCache();
      document.getElementById("__veil_preload__")?.remove();
      restoreAllHiddenElements(document);
    }
  };
  browser.storage.onChanged.addListener(onPreferenceChanged);
  ctx.onInvalidated(() => browser.storage.onChanged.removeListener(onPreferenceChanged));

  const onMessage: Parameters<typeof browser.runtime.onMessage.addListener>[0] = (
    message: unknown,
    sender,
    sendResponse,
  ) => {
    if (sender.id !== browser.runtime.id || !isMessage(message)) return;

    if (message.type === "CANCEL_PAGE_PANEL" && typeof message.requestId === "string") {
      pending.get(message.requestId)?.();
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "TOGGLE_PAGE_PANEL" || message.type === "TOGGLE_SELECTION") {
      if (
        (message.requestId !== undefined && typeof message.requestId !== "string") ||
        (message.url !== undefined && typeof message.url !== "string") ||
        (message.expiresAt !== undefined &&
          (typeof message.expiresAt !== "number" || !Number.isFinite(message.expiresAt)))
      ) {
        sendResponse({ ok: false });
        return;
      }
      if (message.type === "TOGGLE_SELECTION" && selectionHold) {
        sendResponse({ ok: true });
        return;
      }
      const hold = message.type === "TOGGLE_SELECTION" ? {} : undefined;
      if (hold) selectionHold = hold;
      const generation = pageGeneration;
      const url = window.location.href;
      const expiresAt =
        typeof message.expiresAt === "number" ? message.expiresAt : Date.now() + 5000;
      const requestId = message.requestId ?? crypto.randomUUID();
      let settled = false;
      const respond = (response: { ok: boolean; cancelled?: boolean }) => {
        if (settled) return;
        settled = true;
        if (!response.ok && hold && selectionHold === hold) releaseSelectionHold();
        clearTimeout(timer);
        pending.delete(requestId);
        sendResponse(response);
      };
      const cancel = () => respond({ ok: false, cancelled: true });
      const timer = setTimeout(() => respond({ ok: false }), Math.max(0, expiresAt - Date.now()));
      pending.set(requestId, cancel);
      const valid = () =>
        !settled &&
        !ctx.isInvalid &&
        generation === pageGeneration &&
        window.location.href === url &&
        (!message.url || message.url === url) &&
        Date.now() < expiresAt;
      if (Date.now() >= expiresAt) respond({ ok: false });
      else if (!valid()) cancel();
      else
        void preparePanel()
          .then(() => {
            if (Date.now() >= expiresAt) {
              respond({ ok: false });
              return;
            }
            if (!valid() || !panel) {
              cancel();
              return;
            }
            if (message.type === "TOGGLE_SELECTION") {
              if (!panel.isOpen && hidingEnabled) toggleSelectionMode();
              respond({ ok: true });
              return;
            }
            if (ui?.selectionActive) {
              panel.close();
              ui.stopSelectionMode();
            }
            panel.toggle();
            respond({ ok: true });
          })
          .catch(() => respond({ ok: false }));
      return true;
    }

    if (message.type === "REFRESH_HIDING") {
      if (message.origin && message.origin !== window.location.origin) {
        sendResponse({ ok: false });
        return;
      }
      void domReady
        .then(initializeHiding)
        .then(() => {
          if (ctx.isInvalid) throw new Error("Content context invalidated");
          return refreshHiding(message.retainedIds);
        })
        .then(
          () => sendResponse({ ok: true }),
          () => sendResponse({ ok: false }),
        );
      return true;
    }

    if (message.type === "GET_UNDO_COUNT") {
      sendResponse({ count: ui?.getUndoCount() ?? 0 });
      return true;
    }
  };
  browser.runtime.onMessage.addListener(onMessage);
  ctx.onInvalidated(() => browser.runtime.onMessage.removeListener(onMessage));

  ctx.addEventListener(window, "pagehide", () => {
    cancelPending();
    panel?.close(false);
  });

  ctx.addEventListener(window, "pageshow", (event) => {
    if (!event.persisted) return;
    if (hidingEnabled) {
      stopReapplyWatcher();
      void applyStoredHidingAfterReturn().then(() => {
        if (hidingEnabled && !ctx.isInvalid) watchAndReapplyHiding();
      });
    }
  });

  await domReady;
  if (ctx.isInvalid) return;
  try {
    await initializeHiding();
  } catch (error) {
    console.warn("[Less] site preference initialization failed", error);
    return;
  }
}

function onSpaNavigation(): void {
  preview?.clear();
  invalidateRecordCache();
  if (!hidingEnabled || contentContext.isInvalid) return;
  stopReapplyWatcher();
  void applyStoredHiding().then(() => {
    if (hidingEnabled && !contentContext.isInvalid) watchAndReapplyHiding();
  });
}

function toggleSelectionMode(): void {
  if (ui?.selectionActive) ui.stopSelectionMode();
  else ui?.startSelectionMode();
}

function handleGlobalKeyDown(event: KeyboardEvent, preparePanel: () => Promise<void>): void {
  if (panel?.isOpen) return;
  if (event.shiftKey && event.ctrlKey) {
    if (event.key === "E" && import.meta.env.BROWSER !== "chrome") {
      event.preventDefault();
      if (event.repeat) return;
      if (!hidingEnabled) return;
      void preparePanel()
        .then(() => {
          if (hidingEnabled && !panel?.isOpen && !contentContext.isInvalid) toggleSelectionMode();
        })
        .catch((error) => console.warn("[Less] panel initialization failed", error));
      return;
    }
    if (event.key === "Z") {
      event.preventDefault();
      void ui?.restoreLastHidden();
      return;
    }
  }
}

async function refreshHiding(retainedIds?: string[]): Promise<void> {
  preview?.clear();
  stopReapplyWatcher();
  invalidateRecordCache();
  document.getElementById("__veil_preload__")?.remove();
  restoreAllHiddenElements(document);
  if (retainedIds) ui?.reconcileUndoStack(retainedIds);
  if (hidingEnabled) {
    await applyStoredHiding(true);
    if (hidingEnabled && !contentContext.isInvalid) watchAndReapplyHiding();
  }
}

interface Message {
  type: string;
  enabled?: boolean;
  origin?: string;
  retainedIds?: string[];
  requestId?: string;
  url?: string;
  expiresAt?: number;
}

function isMessage(value: unknown): value is Message {
  return typeof value === "object" && value !== null && "type" in value;
}
