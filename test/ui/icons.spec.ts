import { expect, test } from "@playwright/test";
import { module, reset } from "./helpers";

// One icon set (lucide-react), one size and stroke, everywhere. No emoji, no text glyphs.

test.describe("icons", () => {
  test("every icon is lucide at one size and stroke, and no emoji or glyph icons", async ({ page }) => {
    await reset(page);
    await page.getByRole("button", { name: "Gaps" }).click();
    await module(page, "Auth Service").getByTestId("sv-badge-spec").click();
    await expect(page.getByTestId("sv-panel").locator("h2")).toHaveText("Auth Service");

    const icons = await page.evaluate(() =>
      [...document.querySelectorAll<SVGElement>(".sv-header svg, .sv-panel svg, .sv-badge svg, .sv-link svg, .react-flow__controls svg")].map(
        (s) => ({ lucide: s.classList.contains("lucide"), size: s.getAttribute("width"), stroke: getComputedStyle(s).strokeWidth }),
      ),
    );
    expect(icons.length).toBeGreaterThan(10);
    expect(icons.every((i) => i.lucide)).toBe(true);
    expect(new Set(icons.map((i) => `${i.size}/${i.stroke}`)).size).toBe(1);

    const text = await page.evaluate(() => document.body.innerText);
    expect(text).not.toMatch(/[\p{Extended_Pictographic}×‹›]/u);
  });
});
