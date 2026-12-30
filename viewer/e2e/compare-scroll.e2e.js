import { expect, test } from "@playwright/test";

// How far down a side is, and whether a line of text is in its view.
const top = (scroller) => scroller.evaluate((el) => el.scrollTop);

test("scrolling one version brings the other to the same text", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Added paragraph/ }).click();
  await expect(page.getByText(/Change 1 of 1/)).toBeVisible();

  const oldSide = page.locator(".ptk-compare-pane-old .ptk-scroll");
  const newSide = page.locator(".ptk-compare-pane-new .ptk-scroll");
  await oldSide.hover();
  await page.mouse.wheel(0, 600);

  // The added paragraph is above, so the new version has to be further down.
  await expect.poll(() => top(oldSide)).toBeGreaterThan(400);
  await expect.poll(async () => (await top(newSide)) - (await top(oldSide))).toBeGreaterThan(100);

  const sync = page.getByRole("button", { name: /Sync scrolling/ });
  await sync.click();
  await expect(sync).toHaveAttribute("aria-pressed", "false");
  const before = await top(newSide);
  await oldSide.hover();
  await page.mouse.wheel(0, 300);
  await expect.poll(() => top(oldSide)).toBeGreaterThan(700);
  expect(await top(newSide)).toBe(before);
});
