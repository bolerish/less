import type { HiddenElementRecord, MatchInputs } from "~features/record/schema";
import {
  deriveAttributeFingerprints,
  deriveClassTokens,
} from "~features/record/derivation/record-match-signal-derivation";

import type { ElementReadings } from "./element-readings";
import { computeTextMatchScore } from "./text-match-score";

type AnchorNode = NonNullable<MatchInputs["treeAnchor"]>["anchors"][number];

const IDENTITY_SCORE = 8;
const CLASS_TOKEN_SCORE = 2;
const ATTR_FINGERPRINT_SCORE = 2;
const DESCENDANT_ATTR_FINGERPRINT_SCORE = 2;
const TARGET_TEXT_PREVIEW_LENGTH = 120;

export function resolveTreeAnchorTargetElements(
  documentRef: Document,
  record: HiddenElementRecord,
  readings: ElementReadings,
): HTMLElement[] {
  const treeAnchor = record.matchInputs.treeAnchor;
  if (treeAnchor === undefined) return [];

  const scores = new Map<HTMLElement, number>();

  for (const anchor of treeAnchor.anchors) {
    const anchorElements = Array.from(documentRef.querySelectorAll<HTMLElement>(anchor.tagName));
    for (const anchorEl of anchorElements) {
      // Most anchors lead to no target, and scoring them is the expensive part.
      const targets = resolveAnchorTargets(anchorEl, anchor, record, readings);
      if (targets.length === 0) continue;
      const anchorScore = computeAnchorScore(anchorEl, anchor, readings);
      if (anchorScore <= 0) continue;
      for (const target of targets) {
        scores.set(target, (scores.get(target) ?? 0) + anchorScore);
      }
    }
  }

  return resolveTopScored(scores);
}

function resolveTopScored(scores: Map<HTMLElement, number>): HTMLElement[] {
  const sorted = Array.from(scores.entries()).sort(([, a], [, b]) => b - a);
  const top = sorted[0];
  const next = sorted[1];
  if (top === undefined || top[1] <= 0) return [];
  if (next !== undefined && top[1] - next[1] < IDENTITY_SCORE) return [];
  return [top[0]];
}

function computeAnchorScore(
  el: HTMLElement,
  anchor: AnchorNode,
  readings: ElementReadings,
): number {
  let score = 0;

  if (
    anchor.uniqueAttribute !== null &&
    el.getAttribute(anchor.uniqueAttribute.attributeName) === anchor.uniqueAttribute.attributeValue
  ) {
    score += IDENTITY_SCORE;
  }

  if (
    anchor.fullTextFingerprint !== null &&
    readings.readTextFingerprint(el) === anchor.fullTextFingerprint
  ) {
    score += IDENTITY_SCORE;
  }

  score += computeTextMatchScore(readings.readText(el), anchor.text);
  score += computeOverlap(anchor.classTokens, deriveClassTokens(el.className)) * CLASS_TOKEN_SCORE;
  score +=
    computeOverlap(anchor.attributeFingerprints, deriveAttributeFingerprints(el)) *
    ATTR_FINGERPRINT_SCORE;
  score +=
    computeOverlap(
      anchor.descendantAttributeFingerprints,
      readings.readDescendantAttributeFingerprints(el),
    ) * DESCENDANT_ATTR_FINGERPRINT_SCORE;

  return score;
}

function hasMatchingTarget(
  el: HTMLElement,
  record: HiddenElementRecord,
  readings: ElementReadings,
): boolean {
  if (el.tagName.toLowerCase() !== record.target.tagName) return false;
  if (record.target.displayText === null) return true;

  const text = readings.readText(el);
  if (text === undefined) return false;

  const stored = record.target.displayText;
  if (stored.length < TARGET_TEXT_PREVIEW_LENGTH) return text === stored;
  return text === stored || text.startsWith(stored) || text.includes(stored);
}

function resolveAnchorTargets(
  anchorEl: HTMLElement,
  anchor: AnchorNode,
  record: HiddenElementRecord,
  readings: ElementReadings,
): HTMLElement[] {
  switch (anchor.relation) {
    case "self":
      return hasMatchingTarget(anchorEl, record, readings) ? [anchorEl] : [];
    case "parent":
      return Array.from(anchorEl.children).filter(
        (c): c is HTMLElement => c instanceof HTMLElement && hasMatchingTarget(c, record, readings),
      );
    case "grandParent":
      return Array.from(anchorEl.querySelectorAll<HTMLElement>(record.target.tagName)).filter(
        (el) =>
          el.parentElement?.parentElement === anchorEl && hasMatchingTarget(el, record, readings),
      );
    case "child": {
      const parent = anchorEl.parentElement;
      return parent !== null && hasMatchingTarget(parent, record, readings) ? [parent] : [];
    }
    case "previousSibling": {
      const next = anchorEl.nextElementSibling;
      return next instanceof HTMLElement && hasMatchingTarget(next, record, readings) ? [next] : [];
    }
    case "nextSibling": {
      const prev = anchorEl.previousElementSibling;
      return prev instanceof HTMLElement && hasMatchingTarget(prev, record, readings) ? [prev] : [];
    }
    case "descendant": {
      const target = anchorEl.closest<HTMLElement>(record.target.tagName);
      return target !== null &&
        target.contains(anchorEl) &&
        hasMatchingTarget(target, record, readings)
        ? [target]
        : [];
    }
    default: {
      const exhaustive: never = anchor.relation;
      throw new Error(`Unhandled anchor relation: ${exhaustive}`);
    }
  }
}

function computeOverlap(a: string[], b: string[]): number {
  const setB = new Set(b);
  return a.reduce((n, t) => n + (setB.has(t) ? 1 : 0), 0);
}
