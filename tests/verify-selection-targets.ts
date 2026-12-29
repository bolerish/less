/* eslint-disable no-await-in-loop -- Cases share one extension profile and must stay ordered. */
// Selects an ad card in a grid through the real selection flow. The card repeats the structure of
// in-feed ads: images without text, same-size wrappers, and a button in a wrapper without height.
// Build first: node tests/verify-selection-targets.ts --chromium /path/to/Chrome [--build dist/chrome-mv3]
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium, type BrowserContext } from "playwright-core";
declare const chrome: typeof import("wxt/browser").browser;

const { values } = parseArgs({
  options: {
    chromium: { type: "string" },
    build: { type: "string", default: "dist/chrome-mv3" },
  },
});
assert(values.chromium, "Pass --chromium with extension support");

const image = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="160"><rect width="300" height="160" fill="gray"/></svg>')}`;
const video = (title: string) =>
  `<div class="cell"><div class="picture"></div><h3>${title}</h3></div>`;
const pageHTML = `<!doctype html><html><head><style>
  body{margin:0;padding:20px}h3{margin:0;padding:8px}
  #grid{display:flex;flex-wrap:wrap;gap:20px;width:940px}.cell{width:300px}
  .picture{position:relative;height:160px}.picture img{display:block;width:300px;height:160px}
  #backdrop{height:50px;background-image:url("${image}")}#blank{height:20px}
  #play-place{position:absolute;right:8px;bottom:8px}#play{display:block;width:40px;height:40px}
</style></head><body><div id="grid">
  ${video("Baking bread at home")}
  <div class="cell" id="ad"><div id="slot"><div id="layout">
    <div class="picture"><div><img id="ad-image" src="${image}"></div>
      <div id="play-host"><div id="play-place"><button id="play"></button></div></div></div>
    <div id="backdrop"></div><h3 id="ad-title">Sponsored garden tools</h3><div id="blank"></div>
  </div></div></div>
  ${video("Repairing an old radio")}
</div></body></html>`;

const server = createServer((_request, response) => {
  response.writeHead(200, { "content-type": "text/html", "cache-control": "no-store" });
  response.end(pageHTML);
});
const directory = await mkdtemp(join(tmpdir(), "less-selection-targets-"));
let context: BrowserContext | undefined;

try {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  assert(address && typeof address !== "string");
  context = await chromium.launchPersistentContext(join(directory, "profile"), {
    executablePath: values.chromium,
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--enable-unsafe-extension-debugging"],
  });
  const browserCDP = await context.browser()!.newBrowserCDPSession();
  await browserCDP.send("Extensions.loadUnpacked", { path: resolve(values.build) });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  await page.goto(`http://127.0.0.1:${address.port}/`);

  const boxOf = (selector: string) => page.locator(selector).boundingBox();
  const outline = () => boxOf("[data-less-highlight]");

  await startSelection();
  for (const selector of ["#ad-image", "#backdrop"]) {
    await page.locator(selector).hover();
    assert.deepEqual(await outline(), await boxOf(selector), `${selector} can be selected`);
  }
  await page.locator("#blank").hover();
  assert.equal(await outline(), null, "an empty box with nothing to see is still skipped");
  console.log("PASS images without text can be selected");

  await page.locator("#ad-image").hover();
  const steps = await selectCard();
  assert(steps <= 3, `the whole card is a few steps above its image, not ${steps}`);
  console.log(`PASS the whole card is ${steps} steps above its image`);

  await page.locator("#play").hover();
  await selectCard();
  console.log("PASS a button inside a wrapper without height leads to the whole card");

  const adPlace = await boxOf("#ad");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => !document.querySelector("#ad-title")!.checkVisibility());
  assert.equal(await page.locator("[data-veil-hidden]").count(), 1);
  assert.equal(await page.locator("[data-veil-hidden]").getAttribute("id"), "ad");
  await page.waitForFunction(() => !document.querySelector("#ad")!.checkVisibility());
  const nextPlace = await boxOf(".cell:last-child");
  assert.deepEqual(
    [nextPlace?.x, nextPlace?.y],
    [adPlace?.x, adPlace?.y],
    "the next card moves in",
  );
  console.log("PASS hiding the whole card leaves no empty place in the grid");

  // Stops as soon as the outline surrounds the card, as a person would.
  async function selectCard(): Promise<number> {
    const cardBox = JSON.stringify(await boxOf("#ad"));
    for (let steps = 0; steps < 8; steps++) {
      if (JSON.stringify(await outline()) === cardBox) return steps;
      await page.keyboard.press("ArrowUp");
    }
    return assert.fail("the outline never surrounds the whole card");
  }

  async function startSelection(): Promise<void> {
    const deadline = Date.now() + 10_000;
    const send = () =>
      worker.evaluate(async () => {
        for (const tab of await chrome.tabs.query({})) {
          const response = await chrome.tabs
            .sendMessage(tab.id!, { type: "TOGGLE_SELECTION" }, { frameId: 0 })
            .catch(() => undefined);
          if (response?.ok === true) return true;
        }
        return false;
      });
    while (!(await send())) {
      assert(Date.now() < deadline, "Timed out waiting for the extension");
      await new Promise((done) => setTimeout(done, 50));
    }
  }
} finally {
  await context?.close();
  await new Promise<void>((done) => server.close(() => done()));
  await rm(directory, { recursive: true, force: true });
}
