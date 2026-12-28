import type { HiddenElementRecord } from "~features/record/schema";

import { applyHiddenElement } from "./element-hide";
import { createElementReadings } from "./match/element-readings";
import { resolveMatchedElement } from "./match/record-match-resolver";

export function applyRecordsHiding(
  documentRef: Document,
  records: HiddenElementRecord[],
  onMatched?: (record: HiddenElementRecord, element: HTMLElement) => void,
): void {
  let readings = createElementReadings();
  for (const record of records) {
    const result = resolveMatchedElement(documentRef, record, readings);
    if (result.status !== "matched") continue;
    const el = result.matchedElement;
    onMatched?.(record, el);
    applyHiddenElement(el, false);
    // The match callback edits the preload CSS and hiding edits the page.
    readings = createElementReadings();
  }
}
