import type { Page, Request } from "@playwright/test";

/**
 * How many times the server rendered a page for `page` while `act` ran, by how each was asked for: the answer of a Server
 * Action that revalidated something ("action"), a refresh or a navigation ("read"), and the whole document ("load").
 * `act` ends by expecting the result on screen: whatever else its click asks for has left by then.
 */
export async function rendersDuring(page: Page, act: () => Promise<void>) {
    const requests: Request[] = [];
    const note = (request: Request) => void requests.push(request);
    page.on("request", note);
    await act();
    await page.evaluate(() => new Promise<void>((resolve) => requestIdleCallback(() => resolve())));
    page.off("request", note);

    const renders = await Promise.all(
        requests.map(async (request) => {
            const headers = request.headers();
            if (request.isNavigationRequest()) return "load";
            if (headers["next-action"]) return (await request.response())?.headers()["x-action-revalidated"] ? "action" : null;
            const prefetch = headers["next-router-prefetch"] || headers["next-router-segment-prefetch"];
            return headers["rsc"] && !prefetch ? "read" : null;
        }),
    );
    return renders.filter((render) => render !== null);
}
