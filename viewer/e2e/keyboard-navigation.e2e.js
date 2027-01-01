import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const samples = JSON.parse(readFileSync(new URL("../../samples/index.json", import.meta.url)));

async function openNotice(page, notice) {
  await page.goto(`/#notice=${notice.id}&page=1`);

  const firstPage = page.locator('.ptk-viewer .ptk-page[data-page="1"]');

  await expect(firstPage).toBeVisible();
  await expect(
    firstPage.locator(".textLayer .ptk-block, canvas[role='img']").first(),
  ).toBeAttached();
}

test("keyboard navigation scrolls across zoomed pages", async ({ page }) => {
  await openNotice(page, samples[0]);

  const pages = page.getByRole("region", { name: "Pages" });

  // Zoom to 400%.
  const zoomIn = page.getByRole("button", { name: "Zoom in" });
  await zoomIn.focus();

  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Enter");
  }

  await expect(page.locator(".ptk-zoom")).toHaveText("400%");

  await pages.focus();

  // Horizontal overflow: ArrowRight should scroll, not change page.
  const beforeLeft = await pages.evaluate((el) => el.scrollLeft);

  await page.keyboard.press("ArrowRight");

  await expect.poll(() => pages.evaluate((el) => el.scrollLeft)).toBeGreaterThan(beforeLeft);

  // Vertical overflow: PageDown should scroll, not change page.
  const beforeTop = await pages.evaluate((el) => el.scrollTop);

  await page.keyboard.press("PageDown");

  await expect.poll(() => pages.evaluate((el) => el.scrollTop)).toBeGreaterThan(beforeTop);
});
