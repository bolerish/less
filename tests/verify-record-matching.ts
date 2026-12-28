/* eslint-disable no-await-in-loop -- Fixtures share one extension and database. */
// Build first. Saved records whose element is gone fall back to comparing page elements.
// node tests/verify-record-matching.ts --chromium /path/to/Chrome [--build dist/chrome-mv3]
import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium, type BrowserContext } from "playwright-core";
import type { HiddenElementRecord } from "../src/features/record/schema.ts";

const { values } = parseArgs({
  options: {
    chromium: { type: "string" },
    build: { type: "string", default: "dist/chrome-mv3" },
  },
});
assert(values.chromium, "Pass --chromium with extension support");

const CARD_COUNT = 40;
const pages: Record<string, string> = {
  // Hiding #promo also hides .extra in its sibling, which changes the text of #digest.
  "/changed-text": `<style>#board:has(#promo[data-veil-hidden]) .extra{display:none}</style>
    <main id="board"><article id="promo">Promo</article>
    <article id="digest">Weekly digest<span class="extra"> sponsored</span></article></main>`,
  "/gone": `<main>${Array.from({ length: CARD_COUNT }, (_, i) => `<section class="news-card"><p class="news-text">Story ${i}</p></section>`).join("")}</main>`,
};

const directory = await mkdtemp(join(tmpdir(), "less-matching-verify-"));
let context: BrowserContext | undefined;
const server = createServer((request, response) => {
  response.writeHead(200, { "content-type": "text/html", "cache-control": "no-store" });
  response.end(`<!doctype html><html><body>${pages[request.url ?? ""] ?? ""}</body></html>`);
});

try {
  const extension = join(directory, "extension");
  await cp(resolve(values.build), extension, { recursive: true });
  const contentPath = join(extension, "content-scripts/content.js");
  await writeFile(
    contentPath,
    `(${countTextReads.toString()})();\n${await readFile(contentPath, "utf8")}`,
  );
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  assert(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  context = await chromium.launchPersistentContext(join(directory, "profile"), {
    executablePath: values.chromium,
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--enable-unsafe-extension-debugging"],
  });
  const browserCDP = await context.browser()!.newBrowserCDPSession();
  await browserCDP.send("Extensions.loadUnpacked", { path: extension });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  // The first visit creates the database.
  await page.goto(`${origin}/initialize`);
  await page.waitForFunction(() => document.documentElement.dataset.contentReady === "true");

  const visit = async (path: string, records: HiddenElementRecord[]): Promise<string[]> => {
    await worker.evaluate(async (records) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("veil-db");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction("records", "readwrite");
          const store = tx.objectStore("records");
          store.clear();
          for (const record of records) store.put(record);
          tx.oncomplete = () => resolve();
          tx.onabort = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    }, records);
    await page.goto(origin + path);
    await page.waitForFunction(() => Number(document.documentElement.dataset.textReads) > 0);
    // Outlasts the 80 ms reapply pass that follows a repair.
    await page.waitForTimeout(500);
    return page.locator("[data-veil-hidden]").evaluateAll((found) => found.map((el) => el.id));
  };

  const hidden = await visit("/changed-text", [
    anchorRecord(origin, "/changed-text", "1", "article", "Promo"),
    anchorRecord(origin, "/changed-text", "2", "article", "Weekly digest sponsored"),
  ]);
  assert.deepEqual(
    hidden,
    ["promo"],
    "A record must be compared with the page as the previous record left it",
  );
  console.log("PASS text changed by hiding is read again for the next record");

  const gone = await visit(
    "/gone",
    Array.from({ length: 12 }, (_, i) =>
      structureRecord(anchorRecord(origin, "/gone", String(i), "section", `Removed story ${i}`)),
    ),
  );
  assert.deepEqual(gone, []);
  const { textReads, repeatedReads } = await page.evaluate(() => ({
    ...document.documentElement.dataset,
  }));
  assert(Number(textReads) >= CARD_COUNT, "The fixture must reach text comparison");
  assert.equal(repeatedReads, "0", "Records in one pass must share each element's text");
  console.log(`PASS 12 records without an element share ${textReads} text reads`);
} finally {
  await context?.close();
  await new Promise<void>((done) => server.close(() => done()));
  await rm(directory, { recursive: true, force: true });
}

function anchorRecord(
  origin: string,
  path: string,
  id: string,
  tagName: string,
  text: string,
): HiddenElementRecord {
  return {
    id,
    createdAt: Date.now(),
    lastMatchedAt: null,
    matchFailureCount: 0,
    lastSuccessfulStrategy: null,
    scope: "page",
    pageContext: { origin, path, search: "" },
    target: { tagName, displayText: text },
    metadata: { baseUri: origin + path },
    matchPlan: ["ANCHOR"],
    matchInputs: {
      treeAnchor: {
        anchors: [
          {
            relation: "self",
            tagName,
            text,
            fullTextFingerprint: null,
            classTokens: [],
            attributeFingerprints: [],
            descendantAttributeFingerprints: [],
            uniqueAttribute: null,
          },
        ],
      },
    },
  };
}

// Every card scores the same, so the structure comparison reads all of them and picks none.
function structureRecord(record: HiddenElementRecord): HiddenElementRecord {
  return {
    ...record,
    matchPlan: ["ANCHOR", "STRUCTURE"],
    matchInputs: {
      ...record.matchInputs,
      tree: {
        targetFingerprint: {
          tagName: record.target.tagName,
          role: null,
          classTokens: ["news-card"],
          stableClassTokens: ["news-card"],
          generatedClassTokens: [],
          stableAttributes: {},
          attributeFingerprints: [],
        },
        parent: null,
        grandParent: null,
        childTagSummary: ["section"],
        outerSiblingContexts: [],
        relativeIndex: CARD_COUNT * 2,
      },
    },
  };
}

// Runs in the content script's own world. Counts repeated reads of one element within a task.
function countTextReads() {
  const root = document.documentElement;
  const native = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "innerText")!;
  let seen = new Set<HTMLElement>();
  let reads = 0;
  let repeated = 0;
  Object.defineProperty(HTMLElement.prototype, "innerText", {
    ...native,
    get(this: HTMLElement) {
      if (seen.size === 0) setTimeout(() => (seen = new Set()));
      reads++;
      if (seen.has(this)) repeated++;
      seen.add(this);
      root.dataset.textReads = String(reads);
      root.dataset.repeatedReads = String(repeated);
      return native.get!.call(this);
    },
  });
  setTimeout(() => (root.dataset.contentReady = "true"), 500);
}
