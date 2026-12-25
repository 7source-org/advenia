import type { Page } from "@playwright/test";

/**
 * Meets the JavaScript file that has `text` in it, whose name changes with each build, before the page gets it: `act` waits, and
 * the file goes on once it ends, or is lost when it answers "lost".
 */
export async function onChunkWith(page: Page, text: string, act: () => Promise<void | "lost">) {
    const met = { times: 0 };
    await page.route("**/_next/static/chunks/**/*.js", async (route) => {
        const response = await route.fetch();
        if (!(await response.text()).includes(text)) return route.fulfill({ response });
        met.times += 1;
        if ((await act()) === "lost") return route.abort();
        await route.fulfill({ response });
    });
    return met;
}
