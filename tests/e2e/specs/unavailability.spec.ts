import { type Page, expect, test } from "@playwright/test";
import { newUserContext } from "../setup/users";

// Unavailability: a person declares when they can't serve, in Settings and
// through /api/v1/me/unavailabilities.

const signedOut = { storageState: { cookies: [], origins: [] } };

/** Creates an API key for the signed-in user of `page` and returns its value. */
async function createKey(page: Page, access: "Read only" | "Read and write" = "Read and write") {
    await page.goto("/api-keys");
    await page.getByRole("button", { name: "New API key" }).click();
    await page.getByLabel("Name").fill(`Unavailability ${Date.now()}`);
    if (access === "Read only") {
        await page.getByLabel("Access").click();
        await page.getByRole("option", { name: access }).click();
    }
    await page.getByRole("button", { name: "Create key" }).click();
    const key = await page.getByLabel("Key", { exact: true }).inputValue();
    await page.getByRole("button", { name: "Done" }).click();
    return key;
}

test("a person declares, edits and deletes when they can't serve from Settings", async ({ browser, baseURL }) => {
    const { context } = await newUserContext(browser, baseURL!);
    const page = await context.newPage();
    await page.goto("/settings");
    const card = page.locator("[data-slot=card]").filter({ has: page.getByText("When I can't serve", { exact: true }) });
    await expect(card.getByText("No Unavailability yet.")).toBeVisible();

    // A single day, all day, with a reason
    await card.getByRole("button", { name: "Add" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "When can't you serve?" })).toBeVisible();
    await expect(dialog.getByText('No detail needed: "personal reason" is enough.')).toBeVisible();
    await dialog.getByLabel("First day").fill("2030-03-14");
    await dialog.getByLabel("Reason (optional)").fill("Personal reason");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Unavailability saved")).toBeVisible();
    await expect(card.getByText("Thursday, March 14 · All day")).toBeVisible();
    await expect(card.getByText("Holds in all your Churches")).toBeVisible();
    await expect(card.getByText("Reason: Personal reason")).toBeVisible();

    // A window with the end before the start is refused in the form
    await card.getByRole("button", { name: "Edit Thursday, March 14 · All day" }).click();
    await dialog.getByRole("button", { name: "Every week" }).click();
    await dialog.getByLabel("Day of the week").click();
    await page.getByRole("option", { name: "Wednesday" }).click();
    await dialog.getByText("All day", { exact: true }).click();
    await dialog.getByLabel("From").fill("21:00");
    await dialog.getByLabel("Until", { exact: true }).fill("19:00");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog.getByText("The end time must be after the start time, on the same day")).toBeVisible();

    // Then saved as every Wednesday in the evening
    await dialog.getByLabel("From").fill("19:00");
    await dialog.getByLabel("Until", { exact: true }).fill("21:00");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(card.getByText("Every Wednesday · 7:00 PM–9:00 PM")).toBeVisible();

    // Deleted after confirming
    await card.getByRole("button", { name: "Delete Every Wednesday · 7:00 PM–9:00 PM" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("Unavailability deleted")).toBeVisible();
    await expect(card.getByText("No Unavailability yet.")).toBeVisible();
    const listed = await (await context.request.get("/api/v1/me/unavailabilities")).json();
    expect(listed.data).toEqual([]);

    await context.close();
});

test.describe("Unavailability API", () => {
    test("lists, creates, reads, updates and deletes your own, with ETag and If-Match", async ({ browser, baseURL }) => {
        const { context } = await newUserContext(browser, baseURL!);
        const api = context.request;

        const created = await api.post("/api/v1/me/unavailabilities", {
            data: { kind: "dates", startDate: "2030-03-14", endDate: "2030-03-16", startTime: "19:00", endTime: "21:00", reason: " Trip " },
        });
        expect(created.status()).toBe(201);
        const body = await created.json();
        expect(body).toMatchObject({
            scope: "own",
            church: null,
            kind: "dates",
            startDate: "2030-03-14",
            endDate: "2030-03-16",
            weekday: null,
            startTime: "19:00",
            endTime: "21:00",
            reason: "Trip",
            editable: true,
        });
        const etag = created.headers().etag!;

        const list = await (await api.get("/api/v1/me/unavailabilities")).json();
        expect(list).toEqual({ data: [body], pagination: { page: 1, pageSize: 20, total: 1 } });
        const read = await api.get(`/api/v1/me/unavailabilities/${body.id}`);
        expect(read.headers().etag).toBe(etag);

        const updated = await api.patch(`/api/v1/me/unavailabilities/${body.id}`, {
            data: { startTime: null, endTime: null, reason: null },
            headers: { "If-Match": etag },
        });
        expect(updated.status()).toBe(200);
        expect(await updated.json()).toMatchObject({ startDate: "2030-03-14", startTime: null, endTime: null, reason: null });

        // A stale ETag
        const stale = await api.patch(`/api/v1/me/unavailabilities/${body.id}`, {
            data: { reason: "Late" },
            headers: { "If-Match": etag },
        });
        expect(stale.status()).toBe(412);
        expect((await api.delete(`/api/v1/me/unavailabilities/${body.id}`, { headers: { "If-Match": etag } })).status()).toBe(412);

        const deleted = await api.delete(`/api/v1/me/unavailabilities/${body.id}`, { headers: { "If-Match": updated.headers().etag! } });
        expect(deleted.status()).toBe(204);
        expect((await api.get(`/api/v1/me/unavailabilities/${body.id}`)).status()).toBe(404);

        await context.close();
    });

    test("refuses what doesn't hold together, with its code", async ({ browser, baseURL }) => {
        const { context } = await newUserContext(browser, baseURL!);
        const api = context.request;
        for (const [data, code] of [
            [{ kind: "dates", startDate: "2030-03-14", endDate: "2030-03-13" }, "VALIDATION_ERROR"],
            [{ kind: "dates", startDate: "2030-03-14", startTime: "19:00" }, "VALIDATION_ERROR"],
            [{ kind: "dates", startDate: "2030-03-14", reason: "x".repeat(201) }, "VALIDATION_ERROR"],
            [{ kind: "dates", startDate: "2020-03-14" }, "UNAVAILABILITY_ENDED"],
            [{ kind: "weekly", weekday: 3, endDate: "2020-03-14" }, "UNAVAILABILITY_ENDED"],
        ] as const) {
            const response = await api.post("/api/v1/me/unavailabilities", { data });
            expect(response.status(), JSON.stringify(data)).toBe(400);
            expect((await response.json()).error.code).toBe(code);
        }
        const { data } = await (await api.get("/api/v1/me/unavailabilities")).json();
        expect(data).toEqual([]);
        await context.close();
    });

    test("never reaches another person's and requires credentials", async ({ browser, baseURL, playwright }) => {
        const owner = await newUserContext(browser, baseURL!);
        const other = await newUserContext(browser, baseURL!);
        const created = await (
            await owner.context.request.post("/api/v1/me/unavailabilities", { data: { kind: "weekly", weekday: 0 } })
        ).json();

        for (const response of [
            await other.context.request.get(`/api/v1/me/unavailabilities/${created.id}`),
            await other.context.request.patch(`/api/v1/me/unavailabilities/${created.id}`, { data: { reason: "Mine" } }),
            await other.context.request.delete(`/api/v1/me/unavailabilities/${created.id}`),
        ]) {
            expect(response.status()).toBe(404);
            expect((await response.json()).error.code).toBe("UNAVAILABILITY_NOT_FOUND");
        }
        expect((await (await other.context.request.get("/api/v1/me/unavailabilities")).json()).data).toEqual([]);

        const anonymous = await playwright.request.newContext({ baseURL, ...signedOut });
        expect((await anonymous.get("/api/v1/me/unavailabilities")).status()).toBe(401);
        expect((await anonymous.post("/api/v1/me/unavailabilities", { data: { kind: "weekly", weekday: 0 } })).status()).toBe(401);

        await Promise.all([owner.context.close(), other.context.close(), anonymous.dispose()]);
    });

    test("an API key manages its owner's; a read key only reads", async ({ browser, baseURL, playwright }) => {
        const { context } = await newUserContext(browser, baseURL!);
        const page = await context.newPage();
        const [writeKey, readKey] = [await createKey(page), await createKey(page, "Read only")];
        const asKey = (key: string) => playwright.request.newContext({ baseURL, ...signedOut, extraHTTPHeaders: { "x-api-key": key } });
        const [write, read] = await Promise.all([asKey(writeKey), asKey(readKey)]);

        const created = await write.post("/api/v1/me/unavailabilities", { data: { kind: "weekly", weekday: 5, reason: "Shift" } });
        expect(created.status()).toBe(201);
        const { id } = await created.json();
        expect((await (await read.get("/api/v1/me/unavailabilities")).json()).data).toEqual([
            expect.objectContaining({ id, reason: "Shift" }),
        ]);
        expect((await read.post("/api/v1/me/unavailabilities", { data: { kind: "weekly", weekday: 5 } })).status()).toBe(403);
        expect((await read.delete(`/api/v1/me/unavailabilities/${id}`)).status()).toBe(403);
        expect((await write.delete(`/api/v1/me/unavailabilities/${id}`)).status()).toBe(204);

        await Promise.all([context.close(), write.dispose(), read.dispose()]);
    });
});
