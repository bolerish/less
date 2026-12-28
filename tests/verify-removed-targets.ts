/* eslint-disable no-await-in-loop -- Cases share one extension profile and must stay ordered. */
// Hides an item through the real selection flow, changes the page, reloads it, and compares what is
// visible. A saved item that left the page must not take a similar item with it.
// Build first: node tests/verify-removed-targets.ts --chromium /path/to/Chrome [--build dist/chrome-mv3]
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium, type BrowserContext, type Page } from "playwright-core";
declare const chrome: typeof import("wxt/browser").browser;

const { values } = parseArgs({
  options: {
    chromium: { type: "string" },
    build: { type: "string", default: "dist/chrome-mv3" },
  },
});
assert(values.chromium, "Pass --chromium with extension support");

type Case = {
  name: string;
  saved: string;
  // The nth element matching this selector is the one the user hides.
  target: { selector: string; index: number };
  changed: string;
  // Records from earlier versions do not name the section they hide.
  isEarlierRecord?: boolean;
  // Milliseconds after opening at which a script adds the changed list.
  arrivesAfter?: number;
  hiddenAfterChange: string[];
};

const card = (title: string, body: string, className = "story") =>
  `<div class="${className}"><h3>${title}</h3><p>${body}</p></div>`;
const list = (...items: string[]) => `<section id="stories">${items.join("")}</section>`;
const bridge = card("Bridge reopens after repairs", "Trains return to the northern line today");
const museum = card("Museum extends summer hours", "Visitors can stay until ten in the evening");
const harbor = card("Harbor festival sells out", "Organizers add a second weekend of concerts");
const library = card("Library lends garden tools", "Members may borrow spades and ladders");
const shelf = (heading: string, ...items: string[]) =>
  `<div class="shelf"><h2>${heading}</h2>${items.join("")}</div>`;
const clips = [
  card("Cat learns to skate", "Two minutes on a wooden ramp"),
  card("Noodles in one pot", "Dinner is ready before the news"),
];
const newClips = [
  card("Dog guards a melon", "Nobody may touch the fruit"),
  card("Paper plane record", "It flies across the whole gym"),
];
const interviews = shelf("Interviews", bridge, museum);
const newInterviews = shelf("Interviews", harbor, library);
const ad = '<div><canvas width="300" height="90"></canvas></div>';
// A duration label whose hidden words appear in textContent only.
const labeled = (story: string) =>
  story.replace("</p>", "</p><button>1:05 <span hidden>minutes</span> video</button>");
const withShare = (story: string) => story.replace("</p>", "</p><button>Share</button>");

const withTime = (story: string, time: string) =>
  story.replace("</p>", `</p><button>${time}</button>`);
// Regular matching stops eight seconds after opening.
const AFTER_WATCH_WINDOW_MS = 9_000;

const cases: Case[] = [
  {
    name: "removed card leaves its neighbors visible",
    saved: list(bridge, museum, harbor),
    target: { selector: "#stories > div", index: 1 },
    changed: list(bridge, harbor),
    hiddenAfterChange: [],
  },
  {
    name: "new card in the same place stays visible",
    saved: list(bridge, museum, harbor),
    target: { selector: "#stories > div", index: 1 },
    changed: list(bridge, library, harbor),
    hiddenAfterChange: [],
  },
  {
    name: "removed button does not hide the same button of another card",
    saved: list(withShare(bridge), withShare(museum), withShare(harbor)),
    target: { selector: "button", index: 1 },
    changed: list(withShare(bridge), museum, withShare(harbor)),
    hiddenAfterChange: [],
  },
  {
    name: "ad without text stays hidden between new cards",
    saved: list(bridge, ad, museum),
    target: { selector: "canvas", index: 0 },
    changed: list(harbor, ad, library),
    hiddenAfterChange: ["CANVAS"],
  },
  {
    name: "unchanged card stays hidden",
    saved: list(bridge, museum, harbor),
    target: { selector: "#stories > div", index: 1 },
    changed: list(bridge, museum, harbor),
    hiddenAfterChange: ["Museum extends summer hours"],
  },
  {
    name: "unchanged label with hidden words stays hidden",
    saved: list(bridge, labeled(museum), harbor),
    target: { selector: "button", index: 0 },
    changed: list(bridge, labeled(museum), harbor),
    hiddenAfterChange: ["1:05 minutes video"],
  },
  {
    name: "moved card is found",
    saved: list(bridge, museum, harbor),
    target: { selector: "#stories > div", index: 1 },
    changed: list(library, bridge, harbor, museum),
    hiddenAfterChange: ["Museum extends summer hours"],
  },
  {
    name: "card with a new counter, time and class hash is found after it moves",
    saved: list(
      card("Bridge reopens", "Trains return. 2 hours ago, 12 comments", "Card_a1B2c"),
      card("Museum extends hours", "Visitors can stay. 3 hours ago, 40 comments", "Card_a1B2c"),
      card("Harbor festival sells out", "More concerts. 5 hours ago, 7 comments", "Card_a1B2c"),
    ),
    target: { selector: "#stories > div", index: 1 },
    changed: list(
      card("Library lends garden tools", "Borrow ladders. 1 minute ago", "Card_x9Y8z"),
      card("Bridge reopens", "Trains return. 1 day ago, 15 comments", "Card_x9Y8z"),
      card("Museum extends hours", "Visitors can stay. 1 day ago, 52 comments", "Card_x9Y8z"),
      card("Harbor festival sells out", "More concerts. 1 day ago, 9 comments", "Card_x9Y8z"),
    ),
    hiddenAfterChange: ["Museum extends hours"],
  },
  {
    name: "card with an edited headline is found",
    saved: list(bridge, museum, harbor),
    target: { selector: "#stories > div", index: 1 },
    changed: list(bridge, museum.replace("summer", "winter"), harbor),
    hiddenAfterChange: ["Museum extends winter hours"],
  },
  {
    name: "card inside a new wrapper is found",
    saved: list(bridge, museum, harbor),
    target: { selector: "#stories > div", index: 1 },
    changed: list(bridge, `<div>${museum}</div>`, harbor),
    hiddenAfterChange: ["Museum extends summer hours"],
  },
  {
    name: "button inside a new wrapper is found",
    saved: list(withShare(bridge), withShare(museum), withShare(harbor)),
    target: { selector: "button", index: 1 },
    changed: list(
      withShare(bridge),
      withShare(museum).replace(/<button>.*<\/button>/, "<div>$&</div>"),
      withShare(harbor),
    ),
    hiddenAfterChange: ["Share"],
  },
  {
    name: "time label is found after the time changes",
    saved: list(withTime(bridge, "5 hours ago"), withTime(museum, "2 hours ago")),
    target: { selector: "button", index: 1 },
    changed: list(withTime(bridge, "2 hours ago"), withTime(museum, "yesterday")),
    hiddenAfterChange: ["yesterday"],
  },
  {
    name: "removed time label does not hide the time of another card",
    saved: list(withTime(bridge, "5 hours ago"), withTime(museum, "2 hours ago")),
    target: { selector: "button", index: 1 },
    changed: list(withTime(bridge, "2 hours ago"), museum),
    hiddenAfterChange: [],
  },
  {
    name: "shelf stays hidden when it holds other items",
    saved: list(interviews, shelf("Short clips", ...clips)),
    target: { selector: ".shelf", index: 1 },
    changed: list(newInterviews, shelf("Short clips", ...newClips)),
    hiddenAfterChange: ["Dog guards a melon", "Paper plane record"],
  },
  {
    name: "shelf saved by an earlier version stays hidden when it holds other items",
    saved: list(interviews, shelf("Short clips", ...clips)),
    target: { selector: ".shelf", index: 1 },
    isEarlierRecord: true,
    changed: list(newInterviews, shelf("Short clips", ...newClips)),
    hiddenAfterChange: ["Dog guards a melon", "Paper plane record"],
  },
  {
    name: "shelf with other items is found after it moves",
    saved: list(interviews, shelf("Short clips", ...clips)),
    target: { selector: ".shelf", index: 1 },
    changed: list(shelf("Live now", museum, library), harbor, shelf("Short clips", ...newClips)),
    hiddenAfterChange: ["Dog guards a melon", "Paper plane record"],
  },
  {
    name: "another shelf in the place of a removed shelf stays visible",
    saved: list(interviews, shelf("Short clips", ...clips)),
    target: { selector: ".shelf", index: 1 },
    changed: list(newInterviews, shelf("Live now", ...newClips)),
    hiddenAfterChange: [],
  },
  {
    name: "second shelf with the same heading stays hidden and the first stays visible",
    saved: list(shelf("Short clips", bridge, museum), shelf("Short clips", ...clips)),
    target: { selector: ".shelf", index: 1 },
    changed: list(
      interviews,
      shelf("Short clips", harbor, library),
      shelf("Short clips", ...newClips),
    ),
    hiddenAfterChange: ["Dog guards a melon", "Paper plane record"],
  },
  {
    name: "first shelf stays visible while the hidden second one is not on the page",
    saved: list(shelf("Short clips", bridge, museum), shelf("Short clips", ...clips)),
    target: { selector: ".shelf", index: 1 },
    changed: list(shelf("Short clips", ...newClips), harbor),
    hiddenAfterChange: [],
  },
  {
    name: "new item in the place of a hidden shelf item stays visible",
    saved: list(interviews, shelf("Short clips", ...clips)),
    target: { selector: ".shelf > .story", index: 3 },
    changed: list(interviews, shelf("Short clips", ...newClips)),
    hiddenAfterChange: [],
  },
  {
    name: "new card stays visible when the list arrives late",
    saved: list(bridge, museum, harbor),
    target: { selector: "#stories > div", index: 1 },
    changed: list(bridge, library, harbor),
    arrivesAfter: AFTER_WATCH_WINDOW_MS,
    hiddenAfterChange: [],
  },
  {
    name: "unchanged card is found when the list arrives late",
    saved: list(bridge, museum, harbor),
    target: { selector: "#stories > div", index: 1 },
    changed: list(bridge, museum, harbor),
    arrivesAfter: AFTER_WATCH_WINDOW_MS,
    hiddenAfterChange: ["Museum extends summer hours"],
  },
];

let body = "";
const server = createServer((_request, response) => {
  response.writeHead(200, { "content-type": "text/html", "cache-control": "no-store" });
  response.end(`<!doctype html><html><head><style>
    body{margin:0}h3,p{margin:0}#stories>div,.story{padding:24px;width:600px;min-height:60px}
    canvas{background:#ccc}</style></head><body>${body}</body></html>`);
});
const directory = await mkdtemp(join(tmpdir(), "less-removed-targets-"));
let context: BrowserContext | undefined;

try {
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
  await browserCDP.send("Extensions.loadUnpacked", { path: resolve(values.build) });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const readRecordCount = () =>
    worker.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((done, fail) => {
        const request = indexedDB.open("veil-db");
        request.onsuccess = () => done(request.result);
        request.onerror = () => fail(request.error);
      });
      try {
        return await new Promise<number>((done, fail) => {
          const request = db.transaction("records").objectStore("records").count();
          request.onsuccess = () => done(request.result);
          request.onerror = () => fail(request.error);
        });
      } finally {
        db.close();
      }
    });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);

  for (const [index, scenario] of cases.entries()) {
    const url = `${origin}/case-${index}`;
    body = scenario.saved;
    await page.goto(url);
    await startSelection();
    const target = page.locator(scenario.target.selector).nth(scenario.target.index);
    const box = await target.boundingBox();
    assert(box, `${scenario.name}: target is on the page`);
    await page.mouse.move(box.x + 6, box.y + 6);
    await page.mouse.click(box.x + 6, box.y + 6);
    await waitFor(async () => (await readRecordCount()) === index + 1);
    assert.equal(
      await target.getAttribute("data-veil-hidden"),
      "true",
      `${scenario.name}: selection saved the intended element`,
    );

    if (scenario.isEarlierRecord) await removeSavedSections();
    const delay = scenario.arrivesAfter ?? 0;
    body = delay > 0 ? addLater(scenario.changed, delay) : scenario.changed;
    await page.goto(url);
    if (scenario.hiddenAfterChange.length > 0)
      await page.waitForFunction(() => document.querySelector("[data-veil-hidden]") !== null);
    // Matching runs once the page is parsed and again shortly after page changes.
    await page.waitForTimeout(delay + 700);
    assert((await page.locator("#stories").count()) === 1, `${scenario.name}: list is on the page`);
    assert.deepEqual(await readHiddenItems(page), scenario.hiddenAfterChange, scenario.name);
    console.log(`PASS ${scenario.name}`);
  }

  async function removeSavedSections(): Promise<void> {
    await worker.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((done, fail) => {
        const request = indexedDB.open("veil-db");
        request.onsuccess = () => done(request.result);
        request.onerror = () => fail(request.error);
      });
      try {
        await new Promise<void>((done, fail) => {
          const transaction = db.transaction("records", "readwrite");
          transaction.oncomplete = () => done();
          transaction.onabort = () => fail(transaction.error);
          const cursorRequest = transaction.objectStore("records").openCursor();
          cursorRequest.onsuccess = () => {
            const cursor = cursorRequest.result;
            if (cursor === null) return;
            const record = cursor.value;
            delete record.matchInputs.section;
            cursor.update(record);
            cursor.continue();
          };
        });
      } finally {
        db.close();
      }
    });
  }

  async function startSelection(): Promise<void> {
    await waitFor(() =>
      worker.evaluate(async () => {
        const message = { type: "TOGGLE_SELECTION" };
        for (const tab of await chrome.tabs.query({})) {
          const response = await chrome.tabs
            .sendMessage(tab.id!, message, { frameId: 0 })
            .catch(() => undefined);
          if (response?.ok === true) return true;
        }
        return false;
      }),
    );
  }
} finally {
  await context?.close();
  await new Promise<void>((done) => server.close(() => done()));
  await rm(directory, { recursive: true, force: true });
}

function addLater(html: string, delay: number): string {
  return `<main></main><script>setTimeout(() => {
    document.querySelector("main").outerHTML = ${JSON.stringify(html)};
  }, ${delay})</script>`;
}

// Reads what the visitor sees, so an item hidden only by the preload stylesheet counts too.
function readHiddenItems(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("#stories h3, #stories button, #stories canvas")]
      .filter((element) => !element.checkVisibility())
      .map((element) => element.textContent || element.tagName),
  );
}

async function waitFor(check: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!(await check())) {
    assert(Date.now() < deadline, "Timed out waiting for the extension");
    await new Promise((done) => setTimeout(done, 50));
  }
}
