import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { ToolbarView } from "./toolbar-view";
import { isMotionReduced } from "~shared/motion/preference";
import { getLanguage, subscribeLocale } from "~shared/locale/preference";
import type { PanelMessage } from "~features/record/management-messages";
import * as stylex from "@stylexjs/stylex";
import { colorVars, radiusVars } from "@bolerish/tokens/semantic.stylex";
import { createSelectionSurface } from "~features/selection/surface";
import { setContentHostStyles } from "~shared/lib/content-host";
import { getPaintedRect } from "~shared/lib/painted-rect";

export const HIGHLIGHT_ATTR = "data-less-highlight";
export const STATUS_BAR_ATTR = "data-less-ui";

let toolbarRoot: Root | undefined;
let renderToolbar: (() => void) | undefined;
let unsubscribeLocale: (() => void) | undefined;
let disposeHighlightTheme: (() => void) | undefined;
let disposeToolbarTheme: (() => void) | undefined;
let statusCount = 0;
let statusHasUndo = false;
let statusError: PanelMessage | null = null;

let _highlightEl: HTMLDivElement | null = null;
let _statusBarEl: HTMLDivElement | null = null;
export function mountSelectionUI(onClose: () => void, onUndo: () => void): void {
  statusCount = 0;
  statusHasUndo = false;
  statusError = null;
  _highlightEl = buildHighlightOverlay();
  document.documentElement.appendChild(_highlightEl);

  _statusBarEl = buildStatusBar(onClose, onUndo);
  document.documentElement.appendChild(_statusBarEl);
  const syncLanguage = () => {
    if (_statusBarEl) _statusBarEl.lang = getLanguage();
    renderToolbar?.();
  };
  syncLanguage();
  unsubscribeLocale = subscribeLocale(syncLanguage);
}

export function unmountSelectionUI(): void {
  const root = toolbarRoot;
  toolbarRoot = undefined;
  renderToolbar = undefined;
  disposeHighlightTheme?.();
  const toolbar = _statusBarEl;
  const disposeTheme = disposeToolbarTheme;
  if (toolbar) {
    toolbar.inert = true;
    setContentHostStyles(toolbar, { opacity: "0", transform: "translateX(-50%) translateY(12px)" });
    const remove = () => {
      root?.unmount();
      disposeTheme?.();
      toolbar.remove();
    };
    if (isMotionReduced()) remove();
    else setTimeout(remove, 200);
  } else disposeTheme?.();
  disposeHighlightTheme = undefined;
  disposeToolbarTheme = undefined;
  unsubscribeLocale?.();
  unsubscribeLocale = undefined;
  statusCount = 0;
  statusHasUndo = false;
  statusError = null;
  _highlightEl?.remove();
  _highlightEl = null;

  _statusBarEl = null;
}

export function updateHighlight(target: HTMLElement | null): void {
  if (!_highlightEl) return;
  if (target === null) {
    setContentHostStyles(_highlightEl, { display: "none" });
    return;
  }
  const rect = getPaintedRect(target);
  if (rect.width === 0 || rect.height === 0) {
    setContentHostStyles(_highlightEl, { display: "none" });
    return;
  }
  setContentHostStyles(_highlightEl, {
    display: "block",
    top: `${rect.top}px`,
    left: `${rect.left}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
  });
}

export function updateStatusBarContent(count: number, hasUndo: boolean): void {
  statusCount = count;
  statusHasUndo = hasUndo;
  statusError = null;
  renderToolbar?.();
}

export function updateStatusBarError(key: PanelMessage): void {
  statusError = key;
  renderToolbar?.();
}

function buildHighlightOverlay(): HTMLDivElement {
  const { host, disposeTheme } = createSelectionSurface(HIGHLIGHT_ATTR, styles.highlight);
  disposeHighlightTheme = disposeTheme;
  host.setAttribute("aria-hidden", "true");
  setContentHostStyles(host, { top: "0", left: "0", display: "none" });
  return host;
}

function buildStatusBar(onClose: () => void, onUndo: () => void): HTMLDivElement {
  const {
    host: wrapper,
    surface,
    disposeTheme,
  } = createSelectionSurface(STATUS_BAR_ATTR, styles.toolbar);
  disposeToolbarTheme = disposeTheme;
  setContentHostStyles(wrapper, {
    bottom: "74px",
    left: "50%",
    transform: "translateX(-50%) translateY(12px)",
    opacity: "0",
    zIndex: "2147483647",
    display: "inline-flex",
    alignItems: "center",
    pointerEvents: "none",
    whiteSpace: "nowrap",
    width: "max-content",
    maxWidth: "calc(100vw - 24px)",
    userSelect: "none",
    transition: isMotionReduced() ? "none" : "opacity 0.2s ease, transform 0.2s ease",
  });
  requestAnimationFrame(() => {
    if (!wrapper.isConnected || wrapper.inert) return;
    setContentHostStyles(wrapper, { opacity: "1", transform: "translateX(-50%) translateY(0)" });
  });

  const root = createRoot(surface);
  toolbarRoot = root;
  renderToolbar = () =>
    // The toolbar is measured and queried right after mounting.
    flushSync(() =>
      root.render(
        createElement(ToolbarView, {
          count: statusCount,
          hasUndo: statusHasUndo,
          error: statusError,
          portalContainer: surface,
          onUndo,
          onClose,
        }),
      ),
    );

  return wrapper;
}

const styles = stylex.create({
  highlight: {
    backgroundColor: `color-mix(in srgb, ${colorVars.fgFeedbackInfo} 15%, transparent)`,
    borderWidth: 2,
    borderStyle: "solid",
    borderColor: colorVars.fgFeedbackInfo,
    borderRadius: radiusVars.sm,
  },
  toolbar: {
    display: "inline-flex",
    alignItems: "center",
    width: "auto",
    minWidth: 0,
    height: "auto",
  },
});
