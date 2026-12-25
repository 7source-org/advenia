import { type Locator, type Page, expect, test } from "@playwright/test";
import { CHURCH } from "../setup/accounts";

type Motion = { places: string[]; fades: number; moving: string[] };

/**
 * Starts watching, from before it opens, the popup that `selector` finds: `places` gets each distinct place and size it
 * is painted at (relative to its parent, which positions it), `fades` counts the opacity changes it starts, and `moving`
 * names what else it animates.
 */
async function watchMotion(page: Page, selector: string) {
    await page.evaluate((popupSelector) => {
        const motion: Motion = { places: [], fades: 0, moving: [] };
        Object.assign(window, { motion });
        const seen = new WeakSet<Animation>();
        const readAnimations = () => {
            const popup = document.querySelector(popupSelector);
            // The browser starts a transition only from a style it has worked out: read the one the popup opens with
            if (popup) void getComputedStyle(popup).opacity;
            for (const animation of popup?.getAnimations() ?? []) {
                if (seen.has(animation)) continue;
                seen.add(animation);
                const frames = (animation.effect as KeyframeEffect).getKeyframes();
                for (const property of new Set(frames.flatMap(Object.keys))) {
                    if (["offset", "computedOffset", "easing", "composite"].includes(property)) continue;
                    const values = new Set(frames.flatMap((frame) => (property in frame ? [String(frame[property])] : [])));
                    if (property === "opacity") motion.fades += 1;
                    // A keyframe that names a transform but moves nothing is still
                    else if ([...values].some((value) => !isStill(value))) motion.moving.push(`${property}: ${[...values].join(" -> ")}`);
                }
            }
        };
        const isStill = (value: string) =>
            ["none", "blur(0px)", "blur(0)"].includes(value) || (/^(translate|matrix)/.test(value) && new DOMMatrix(value).isIdentity);
        for (const type of ["animationstart", "transitionrun"]) document.addEventListener(type, readAnimations);
        // Read with the change that starts them too: on a slow machine a short one is over before its event arrives
        new MutationObserver(readAnimations).observe(document, { subtree: true, childList: true, attributes: true });
        const paint = () => {
            const popup = document.querySelector(popupSelector);
            const parent = popup?.parentElement?.getBoundingClientRect();
            if (popup && parent) {
                const { x, y, width, height } = popup.getBoundingClientRect();
                const place = [x - parent.x, y - parent.y, width, height].map(Math.round).join(" ");
                if (!motion.places.includes(place)) motion.places.push(place);
            }
            requestAnimationFrame(paint);
        };
        requestAnimationFrame(paint);
    }, selector);
}

const motionSeen = (page: Page) => page.evaluate(() => (window as unknown as { motion: Motion }).motion);

/** Opens and closes the popup, and returns the motion it showed once it has left the document. */
async function motionOf(page: Page, selector: string, popup: Locator, open: () => Promise<void>) {
    await watchMotion(page, selector);
    await open();
    await expect(popup).toBeVisible();
    // Closed only once it is fully in: before that there is nothing to fade out of
    await expect.poll(async () => (await motionSeen(page)).fades).toBe(1);
    await expect(page.locator(selector)).toHaveCSS("opacity", "1");
    await page.keyboard.press("Escape");
    await expect(page.locator(selector)).toHaveCount(0);
    return motionSeen(page);
}

/** One fade in and one fade out, painted in a single place, with nothing else animated. */
const ONLY_FADES = { places: [expect.any(String)], fades: 2, moving: [] };

test.describe("someone who asked for less motion", () => {
    test.use({ contextOptions: { reducedMotion: "reduce" } });

    test("a dialog only fades, and leaves the document when it closes", async ({ page }) => {
        // One whose form comes with the page: a form loaded on demand changes the dialog's height as it arrives
        await page.goto("/settings");
        const motion = await motionOf(page, '[data-slot="dialog-content"]', page.getByRole("dialog", { name: "Change your e-mail" }), () =>
            page.getByRole("button", { name: "Change", exact: true }).click(),
        );
        expect(motion).toEqual(ONLY_FADES);
    });

    test("a menu only fades, and leaves the document when it closes", async ({ page }) => {
        await page.goto("/api-keys");
        const motion = await motionOf(page, '[data-slot="dropdown-menu-content"]', page.getByRole("menu"), () =>
            page.getByRole("button", { name: "Change theme" }).click(),
        );
        expect(motion).toEqual(ONLY_FADES);
    });

    test("the mobile menu only fades, and leaves the document when it closes", async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(`/${CHURCH.slug}`);
        // The server sends the desktop menu, which the page drops once it is ready: the button may not answer before
        await expect(page.locator('[data-slot="sidebar"]')).toHaveCount(0);
        const motion = await motionOf(page, '[data-slot="sidebar"][data-mobile="true"]', page.getByRole("dialog"), () =>
            page.locator('[data-slot="sidebar-trigger"]').click(),
        );
        expect(motion).toEqual(ONLY_FADES);
    });

    test("loops stand still and a view transition does not run", async ({ page }) => {
        await page.goto("/api-keys");
        const running = await page.evaluate(async () => {
            const loops = ["animate-spin", "animate-pulse"].map((name) => {
                const element = document.body.appendChild(document.createElement("div"));
                element.className = name;
                return element.getAnimations().length;
            });
            const transition = document.startViewTransition(() => {
                document.body.append("changed");
            });
            await transition.ready;
            const views = document
                .getAnimations()
                .filter(({ effect }) => (effect as KeyframeEffect).pseudoElement?.startsWith("::view-transition"));
            await transition.finished;
            return { loops, views: views.length };
        });
        expect(running).toEqual({ loops: [0, 0], views: 0 });
    });
});

test("the sidebar changes width at once", async ({ page }) => {
    await page.goto(`/${CHURCH.slug}`);
    const sidebar = page.locator('[data-slot="sidebar"]');
    await sidebar.evaluate((element) => {
        const widths: number[] = [];
        Object.assign(window, { widths });
        const container = element.querySelector('[data-slot="sidebar-container"]')!;
        const paint = () => {
            const width = Math.round(container.getBoundingClientRect().width);
            if (widths.at(-1) !== width) widths.push(width);
            requestAnimationFrame(paint);
        };
        requestAnimationFrame(paint);
    });
    const widths = () => page.evaluate(() => (window as unknown as { widths: number[] }).widths);
    await expect.poll(widths).toHaveLength(1);
    await page.locator('[data-slot="sidebar-trigger"]').click();
    await expect(sidebar).toHaveAttribute("data-state", "collapsed");
    await expect.poll(async () => (await widths()).at(-1)).toBeLessThan(100);
    expect(await widths(), "the open width, then the collapsed one").toHaveLength(2);
});
