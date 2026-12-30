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
  // The page also changes something else all the time, like a live ticker.
  isBusy?: boolean;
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

const KEEP_CHANGING = `<footer></footer><script>setInterval(() => {
  document.querySelector("footer").replaceChildren(document.createElement("i"));
}, 20)</script>`;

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
  // The saved place is the third one, so the saved selector matches nothing in these lists.
  {
    name: "card that moved up is found when the list arrives late",
    saved: list(bridge, museum, harbor),
    target: { selector: "#stories > div", index: 2 },
    changed: list(bridge, harbor),
    arrivesAfter: AFTER_WATCH_WINDOW_MS,
    hiddenAfterChange: ["Harbor festival sells out"],
  },
  {
    name: "card that moved up is found while the page keeps changing",
    saved: list(bridge, museum, harbor),
    target: { selector: "#stories > div", index: 2 },
    changed: list(bridge, harbor),
    arrivesAfter: 500,
    isBusy: true,
    hiddenAfterChange: ["Harbor festival sells out"],
  },
  {
    name: "new cards stay visible while the page keeps changing",
    saved: list(bridge, museum, harbor),
    target: { selector: "#stories > div", index: 2 },
    changed: list(bridge, library),
    arrivesAfter: 500,
    isBusy: true,
    hiddenAfterChange: [],
  },
];

let body = "";
const server = createServer((_request, response) => {
  // "no-store" would keep pages out of the back/forward cache.
  response.writeHead(200, { "content-type": "text/html", "cache-control": "no-cache" });
  response.end(`<!doctype html><html><head><style>
    body{margin:0}h3,p{margin:0}#stories>div,.story,#offer{padding:24px;width:600px;min-height:60px}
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
    // Playwright turns the back/forward cache off. The last case needs it.
    ignoreDefaultArgs: ["--disable-extensions", "--disable-back-forward-cache"],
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
    await hideItem(scenario.target, scenario.name);

    if (scenario.isEarlierRecord) await removeSavedSections();
    const delay = scenario.arrivesAfter ?? 0;
    body = delay > 0 ? addLater(scenario.changed, delay) : scenario.changed;
    if (scenario.isBusy) body += KEEP_CHANGING;
    await page.goto(url);
    if (scenario.hiddenAfterChange.length > 0)
      await page.waitForFunction(() => document.querySelector("[data-veil-hidden]") !== null);
    // Matching runs once the page is parsed and again shortly after page changes.
    await page.waitForTimeout(delay + 700);
    assert((await page.locator("#stories").count()) === 1, `${scenario.name}: list is on the page`);
    assert.deepEqual(await readHiddenItems(page), scenario.hiddenAfterChange, scenario.name);
    console.log(`PASS ${scenario.name}`);
  }

  // The next card moves under the resting pointer. Its hover effect would look like a remnant.
  body = list(bridge, museum, harbor);
  await page.goto(`${origin}/hover`);
  await startSelection();
  const box = await page.locator("#stories > div").nth(1).boundingBox();
  assert(box);
  const isNextCardHovered = () =>
    page
      .locator("#stories > div")
      .nth(2)
      .evaluate((card) => card.matches(":hover"));
  await page.mouse.move(box.x + 6, box.y + 6);
  await page.mouse.click(box.x + 6, box.y + 6);
  await page.waitForFunction(() => document.querySelector("[data-veil-hidden]"));
  await page.mouse.move(box.x + 8, box.y + 7);
  await page.evaluate(() => new Promise((done) => setTimeout(done, 200)));
  assert.equal(await isNextCardHovered(), false, "a resting pointer does not hover the next card");
  await page.mouse.move(box.x + 30, box.y + 8);
  await waitFor(isNextCardHovered);
  await page.keyboard.press("Escape");
  console.log("PASS next item reacts to the pointer only after it moves");

  // The header is saved for the whole site, so hiding it on one page also hides it on the others.
  const header = `<header id="offer"><p>Try the evening edition for one dollar</p></header>`;
  body = header + list(bridge, museum, harbor);
  await page.goto(`${origin}/first`);
  await hideItem({ selector: "#stories > div", index: 1 }, "before leaving the page");
  await page.evaluate(() => (document.documentElement.dataset.kept = "true"));
  await page.goto(`${origin}/second`);
  await hideItem({ selector: "#offer", index: 0 }, "on the second page");
  await goBackToKeptPage();
  await page.waitForFunction(() => !document.querySelector("#offer")!.checkVisibility());
  assert.deepEqual(await readHiddenItems(page), ["Museum extends summer hours"]);
  console.log("PASS item hidden on another page is hidden after going back");

  await hideItem({ selector: "#stories > div", index: 2 }, "after going back");
  console.log("PASS item can be hidden after going back");

  await page.goto(`${origin}/second`);
  await showAgain("Try the evening edition for one dollar");
  await goBackToKeptPage();
  await page.waitForFunction(() => document.querySelector("#offer")!.checkVisibility());
  assert.deepEqual(await readHiddenItems(page), [
    "Museum extends summer hours",
    "Harbor festival sells out",
  ]);
  console.log("PASS item shown again on another page is visible after going back");

  async function hideItem(item: Case["target"], step: string): Promise<void> {
    const recordCount = await readRecordCount();
    await startSelection();
    const target = page.locator(item.selector).nth(item.index);
    const box = await target.boundingBox();
    assert(box, `${step}: target is on the page`);
    await page.mouse.move(box.x + 6, box.y + 6);
    await page.mouse.click(box.x + 6, box.y + 6);
    await waitFor(async () => (await readRecordCount()) === recordCount + 1);
    assert.equal(
      await target.getAttribute("data-veil-hidden"),
      "true",
      `${step}: selection saved the intended element`,
    );
    // A page from the back/forward cache would still be in selection mode.
    await page.keyboard.press("Escape");
  }

  async function goBackToKeptPage(): Promise<void> {
    await page.goBack({ waitUntil: "commit" });
    assert.equal(
      await page.evaluate(() => document.documentElement.dataset.kept),
      "true",
      "The page comes from the back/forward cache",
    );
  }

  // Uses the message that the panel sends, from an extension page.
  async function showAgain(displayText: string): Promise<void> {
    const extensionPage = await context!.newPage();
    await extensionPage.goto(new URL("/failure.html", worker.url()).href);
    const isRestored = await extensionPage.evaluate(
      async ({ origin, displayText }) => {
        const list = await chrome.runtime.sendMessage({ type: "LIST_HIDDEN_ITEMS", origin });
        const item = list.records.find(
          ({ target }: { target: { displayText: string } }) => target.displayText === displayText,
        );
        const response = await chrome.runtime.sendMessage({
          type: "RESTORE_HIDDEN_ITEM",
          origin,
          id: item.id,
        });
        return response.ok;
      },
      { origin, displayText },
    );
    assert(isRestored, "The item is shown again");
    await extensionPage.close();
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
