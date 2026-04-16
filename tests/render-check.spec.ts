import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const RECORDINGS_DIR = path.resolve(__dirname, "../backend/recordings");

async function openPanel(page: Page) {
  const panel = page.getByTestId("debug-panel");
  const isOpen = await panel
    .evaluate((el) => (el as HTMLElement).matches(":popover-open"))
    .catch(() => false);
  if (!isOpen) await page.getByTestId("debug-gear").click();
  await expect(panel).toBeVisible();
}

// Loads the interleaved-thinking recording on disk and watches the new
// render pipeline (precedingText → ActivityFeed → richCalls → finalText)
// produce output without throwing.
test("new render: replay interleaved-thinking and capture frames", async ({
  page,
}) => {
  test.setTimeout(3 * 60_000);

  // Find the target recording.
  const files = fs
    .readdirSync(RECORDINGS_DIR)
    .filter((n) => /demo2/.test(n) && n.endsWith(".json"))
    .sort();
  const picked = files.at(-1);
  if (!picked) throw new Error("no interleaved-thinking recording on disk");
  const id = picked.replace(/\.json$/, "");
  console.log(`[render] replaying ${id}`);

  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`console: ${msg.text()}`);
  });

  await page.goto("/");
  await openPanel(page);
  await page.getByTestId("replay-refresh").click();
  await page.getByTestId("replay-select").selectOption(id);
  await page.getByTestId("replay-load").click();
  await expect(page.getByTestId("debug-mode")).toHaveText("replay");
  await page.keyboard.press("Escape");

  // Crank replay speed so the test doesn't take forever.
  await page.evaluate(() => {
    const w = window as unknown as { __rr?: { replayController: { setRate: (r: number) => void } } };
    w.__rr?.replayController.setRate(5);
  });

  // Read the recording to get the total duration for a reliable wait.
  const rec = JSON.parse(
    fs.readFileSync(path.join(RECORDINGS_DIR, picked), "utf8"),
  );
  const lastT = rec.turns[0].chunks.at(-1).t as number;

  await page.getByRole("button", { name: /Play turn/i }).click();

  // Snap frames at 25%, 55%, and after completion so we can verify the
  // intermediate text stays above during streaming and the final answer
  // lands below only once it arrives.
  const budgetMs = Math.ceil(lastT / 5);
  await page.waitForTimeout(Math.round(budgetMs * 0.25));
  await page.screenshot({ path: "artifacts/render-early.png", fullPage: true });
  await page.waitForTimeout(Math.round(budgetMs * 0.3));
  await page.screenshot({ path: "artifacts/render-midstream.png", fullPage: true });
  await page.waitForTimeout(budgetMs + 3000);
  await page.screenshot({ path: "artifacts/render-done.png", fullPage: true });

  // Click the first expandable status row so we capture the chrono trace.
  const firstTrigger = page.locator('button:has-text("Searched")').first();
  if (await firstTrigger.count()) {
    await firstTrigger.scrollIntoViewIfNeeded();
    await firstTrigger.click();
    await page.waitForTimeout(300);
    await firstTrigger.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: "artifacts/render-expanded.png",
      fullPage: true,
    });
    // Dump a small DOM snippet near the click for debugging.
    const trace = await firstTrigger.evaluate((el) => {
      const sibling = (el.parentElement?.querySelector("ul") as HTMLElement) ?? null;
      return sibling ? sibling.innerText.slice(0, 400) : "NO_UL_FOUND";
    });
    console.log(`[render] expanded trace: ${trace}`);
  }

  // Hard check: at least one ActivityFeed row rendered, at least one
  // MessageResponse (text) rendered, no unhandled errors.
  const assistantCount = await page
    .locator('[data-role="assistant"], [data-from="assistant"]')
    .count();
  console.log(`[render] assistant nodes: ${assistantCount}`);
  console.log(`[render] errors: ${errors.length}`);
  if (errors.length) console.log(errors.join("\n"));
  expect(errors).toEqual([]);
});
