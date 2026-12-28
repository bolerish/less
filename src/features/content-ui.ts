// Everything only an opened Less needs. content.ts imports this module on first use, so a page
// where Less stays closed never evaluates it.
import "@bolerish/ui/global.css";

export { createHiddenItemPreview } from "~features/element-hiding/preview";
export { createPagePanel } from "~features/page-panel/mount";
export {
  getUndoCount,
  reconcileUndoStack,
  restoreLastHidden,
  selectionActive,
  startSelectionMode,
  stopSelectionMode,
  subscribeSelection,
} from "~features/selection/session";
export { initializeLocale } from "~shared/locale/preference";
export { initializeMotionPreference } from "~shared/motion/preference";
export { loadContentStyles } from "~shared/styles/content-styles";
export { initializeTheme } from "~shared/theme/_model/theme";
