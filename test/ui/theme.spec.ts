import { expect, test, type Page } from "@playwright/test";
import { module, reset } from "./helpers";

// The canvas has its own look: light by default, dark only when picked in Settings
// (or "System" on a dark OS), pastel blue accents, grey neutrals, no gold.

const theme = (page: Page) => page.locator("html").getAttribute("data-theme");
const bg = (page: Page, sel: string) => page.locator(sel).first().evaluate((el) => getComputedStyle(el).backgroundColor);

/** A busy canvas for the picture: the Gaps panel open and a Gap's modules highlighted. */
async function busyCanvas(page: Page) {
  await reset(page);
  await page.getByRole("button", { name: "Gaps" }).click();
  await page.getByTestId("sv-gaps-panel").getByRole("button", { name: /Fix checkout/ }).click();
  await expect(module(page, "Orders").getByTestId("sv-module")).toHaveAttribute("data-highlight", "true");
  await page.mouse.move(0, 0);
}

async function pickTheme(page: Page, name: "Light" | "Dark" | "System") {
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("radio", { name }).click();
  await page.getByRole("button", { name: "Close panel" }).click();
}

/** Any yellow or gold colour in use outside the "amended" diff fill/border. */
async function goldInUse(page: Page) {
  return page.evaluate(() => {
    const hits: string[] = [];
    const isGold = (c: string) => {
      const m = c.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/);
      if (!m || m[4] === "0") return false;
      const [r, g, b] = [+m[1]! / 255, +m[2]! / 255, +m[3]! / 255];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      if (max - min < 0.12) return false; // grey
      const h =
        max === r ? (60 * ((g - b) / (max - min)) + 360) % 360 : max === g ? 60 * ((b - r) / (max - min)) + 120 : 60 * ((r - g) / (max - min)) + 240;
      return h >= 30 && h <= 65;
    };
    for (const el of document.querySelectorAll<HTMLElement>("body *")) {
      if (el.closest(".sv-delta-modified")) continue;
      const s = getComputedStyle(el);
      for (const c of [s.color, s.backgroundColor, s.borderTopColor, s.borderLeftColor, s.fill, s.stroke])
        if (isGold(c)) hits.push(`${el.className || el.tagName}: ${c}`);
    }
    return hits;
  });
}

test.describe("theme", () => {
  test("light by default, even on a dark OS", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await busyCanvas(page);
    expect(await theme(page)).toBe("light");
    expect(await bg(page, "body")).toBe("rgb(255, 255, 255)");
    expect(await bg(page, ".react-flow__background")).toBe("rgb(251, 251, 252)");
    // Gap highlight is pastel blue, not gold.
    expect(await bg(page, ".sv-module.is-highlight")).toBe("rgb(232, 241, 251)");
    expect(await goldInUse(page)).toEqual([]);
    await expect(page).toHaveScreenshot("canvas-light.png", { maxDiffPixelRatio: 0.02, mask: [page.locator(".sv-project-select")] });
  });

  test("dark is picked in Settings and survives a reload", async ({ page }) => {
    await busyCanvas(page);
    await pickTheme(page, "Dark");
    expect(await theme(page)).toBe("dark");
    expect(await bg(page, ".react-flow__background")).toBe("rgb(22, 24, 27)");

    await page.reload();
    await expect(module(page, "Web App")).toBeVisible();
    expect(await theme(page)).toBe("dark");
    await page.getByRole("button", { name: "Gaps" }).click();
    await page.getByTestId("sv-gaps-panel").getByRole("button", { name: /Fix checkout/ }).click();
    await page.mouse.move(0, 0);
    expect(await goldInUse(page)).toEqual([]);
    await expect(page).toHaveScreenshot("canvas-dark.png", { maxDiffPixelRatio: 0.02, mask: [page.locator(".sv-project-select")] });
  });

  test('"System" follows the OS', async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await reset(page);
    await pickTheme(page, "System");
    expect(await theme(page)).toBe("dark");
    await page.emulateMedia({ colorScheme: "light" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await pickTheme(page, "Light");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  });
});
