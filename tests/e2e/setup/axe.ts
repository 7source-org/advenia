import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/** WCAG 2.2 AA, the level every screen meets. */
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/** Best practices the WCAG scan leaves out, checked with it: no heading skips a level (an `h1`, then an `h3`). */
const BEST_PRACTICES = { "heading-order": { enabled: true } };

type Options = {
    /** Names the scan in the failure message, e.g. the screen or dialog being checked. */
    label?: string;
    /** Scans once per scheme, emulating it first; leave it out to scan the scheme the page already shows. */
    colorSchemes?: readonly ("light" | "dark")[];
    /** Scans only this CSS selector instead of the whole page. */
    include?: string;
};

/**
 * Waits until the page is still, then expects no WCAG 2.2 AA violation and no skipped heading level. "Still" means no toast on screen, nothing
 * `aria-busy`, no running animation or transition and a title: axe measures contrast and names mid-transition otherwise. A
 * failure lists each violation with the HTML of the elements it found, so the message alone shows what to fix.
 */
export async function expectAccessible(page: Page, { label, colorSchemes, include }: Options = {}) {
    for (const colorScheme of colorSchemes ?? [undefined]) {
        if (colorScheme) await page.emulateMedia({ colorScheme });
        await expect(page.locator("[data-sonner-toast]"), "a toast is still on screen").toHaveCount(0, { timeout: 15_000 });
        await expect(page.locator('[aria-busy="true"]'), "an element is still aria-busy").toHaveCount(0, { timeout: 15_000 });
        // An endless one (the spinner of something in progress) never settles and hides nothing from the scan
        await page.waitForFunction(() =>
            document
                .getAnimations()
                .every(({ playState, effect }) => playState !== "running" || effect?.getTiming().iterations === Infinity),
        );
        // A change of the address, such as another tab, leaves the page without its title for an instant
        await expect(page, "the page has no title").toHaveTitle(/\S/);
        const builder = new AxeBuilder({ page }).options({ runOnly: { type: "tag", values: WCAG_TAGS }, rules: BEST_PRACTICES });
        const { violations } = await (include ? builder.include(include) : builder).analyze();
        expect(
            violations.map(({ id, impact, nodes }) => `${impact} ${id}: ${nodes.map((node) => node.html).join(" | ")}`),
            [label, colorScheme].filter(Boolean).join(" ") || undefined,
        ).toEqual([]);
    }
}
