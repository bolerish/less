/* eslint-disable no-await-in-loop -- Each page must settle before the next one is opened. */
// Build first. Counts the content script code that Chrome really ran, not elapsed time.
// node tests/verify-on-demand-ui.ts --chromium /path/to/Chrome [--build dist/chrome-mv3]
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium, type CDPSession, type Page } from "playwright-core";
declare const chrome: typeof import("wxt/browser").browser;
declare global {
  var startedMessages: number;
}

// Hiding, matching and messaging run about 19,000 characters. With the UI in the startup path it was 177,000.
const CLOSED_PAGE_LIMIT = 60_000;

const { values } = parseArgs({
  options: {
    chromium: {
      type: "string",
      default: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    },
    build: { type: "string", default: "dist/chrome-mv3" },
  },
});
const directory = await mkdtemp(join(tmpdir(), "less-on-demand-"));
const server = createServer((request, response) => {
  response.setHeader("Content-Type", "text/html");
  if (request.url === "/strict")
    response.setHeader("Content-Security-Policy", "default-src 'none'; sandbox allow-same-origin");
  response.end(
    '<!doctype html><html lang="en"><title>Less fixture</title><h1>Reading page</h1></html>',
  );
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const address = server.address();
assert(address && typeof address !== "string");
const origin = `http://127.0.0.1:${address.port}`;
const context = await chromium.launchPersistentContext(join(directory, "profile"), {
  executablePath: values.chromium,
  headless: true,
  ignoreDefaultArgs: ["--disable-extensions"],
  args: ["--enable-unsafe-extension-debugging"],
});
context.setDefaultTimeout(8000);

try {
  const browserCDP = await context.browser()!.newBrowserCDPSession();
  const { id } = await browserCDP.send("Extensions.loadUnpacked", { path: resolve(values.build) });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  await worker.evaluate(() => chrome.runtime.getManifest());

  async function clickToolbar(page: Page) {
    await page.bringToFront();
    const { targetInfos } = await browserCDP.send("Target.getTargets", {
      filter: [{ type: "tab" }],
    });
    const target = targetInfos.find(({ url }) => url === page.url());
    assert(target);
    await browserCDP.send("Extensions.triggerAction", { id, targetId: target.targetId });
  }
  async function pressSelectionShortcut(page: Page) {
    await page.bringToFront();
    await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      // Headless Chrome does not route browser commands from synthetic keys.
      (
        chrome.commands.onCommand as unknown as {
          dispatch: (command: string, tab: unknown) => void;
        }
      ).dispatch("toggle-selection", tab);
    });
  }

  for (const [path, open, surface] of [
    ["/panel", clickToolbar, "[data-less-panel]"],
    ["/selection", pressSelectionShortcut, "[data-less-ui]"],
    ["/strict", clickToolbar, "[data-less-panel]"],
  ] as const) {
    const page = await context.newPage();
    await page.addInitScript(() => {
      globalThis.startedMessages = 0;
      addEventListener("message", ({ data }) => {
        if (String(data?.type).endsWith(":content:wxt:content-script-started")) startedMessages++;
      });
    });
    const cdp = await context.newCDPSession(page);
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.startPreciseCoverage", { callCount: false, detailed: false });
    await page.goto(origin + path);
    // The content script answers only after its first evaluation.
    await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      await chrome.tabs.sendMessage(tab.id!, { type: "REFRESH_HIDING" }, { frameId: 0 });
    });
    const closed = await countExecutedCharacters(cdp);
    assert(closed > 0, `${path}: coverage sees the content script`);
    assert(
      closed < CLOSED_PAGE_LIMIT,
      `${path}: a page with Less closed ran ${closed} characters of content.js, limit ${CLOSED_PAGE_LIMIT}`,
    );
    if (path !== "/strict")
      assert.equal(
        await page.evaluate(() => startedMessages),
        0,
        `${path}: no startup postMessage, which would make V8 parse content.js twice`,
      );
    await open(page);
    await page.locator(surface).waitFor({ state: "attached" });
    const opened = await countExecutedCharacters(cdp);
    assert(opened > CLOSED_PAGE_LIMIT, `${path}: opening Less runs the UI, ${opened} characters`);
    console.log(`PASS ${path}: ${closed} characters run while closed, ${opened} by opening Less`);
    await page.close();
  }
} finally {
  await context.close();
  await new Promise<void>((done) => server.close(() => done()));
  await rm(directory, { recursive: true, force: true });
}

// Precise coverage reports what ran since the previous call. Nested ranges override their parent.
async function countExecutedCharacters(cdp: CDPSession): Promise<number> {
  const { result } = await cdp.send("Profiler.takePreciseCoverage");
  let total = 0;
  for (const script of result) {
    if (!script.url.endsWith("/content-scripts/content.js")) continue;
    const ranges = script.functions
      .flatMap((entry) => entry.ranges)
      .sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
    const executed = new Uint8Array(Math.max(0, ...ranges.map(({ endOffset }) => endOffset)));
    for (const { startOffset, endOffset, count } of ranges)
      executed.fill(count > 0 ? 1 : 0, startOffset, endOffset);
    for (const character of executed) total += character;
  }
  return total;
}
