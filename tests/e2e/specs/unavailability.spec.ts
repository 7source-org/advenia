import { type APIRequestContext, type Browser, type Page, expect, test } from "@playwright/test";
import { churchRunByNewLogin, linkToChurch, unique } from "../setup/churches";
import { expectAccessible } from "../setup/axe";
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
    await expect(dialog.getByText("No detail needed: “personal reason” is enough.")).toBeVisible();
    await dialog.getByLabel("First day").fill("2030-03-14");
    await dialog.getByLabel("Reason (optional)").fill("Personal reason");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Unavailability saved")).toBeVisible();
    await expect(card.getByText("Thursday, March 14, 2030 · All day")).toBeVisible();
    await expect(card.getByText("Holds in all your Churches")).toBeVisible();
    await expect(card.getByText("Reason: Personal reason")).toBeVisible();

    // A window with the end before the start is refused in the form
    await card.getByRole("button", { name: "Edit Thursday, March 14, 2030 · All day" }).click();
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

/**
 * A Church whose administrator publishes Schedules of its Sound Ministry assigning `person` (a signed-in login linked
 * to it) in Services on 2030-03-14: one per name, at the hours given.
 */
async function scheduledOn14March(
    request: APIRequestContext,
    browser: Browser,
    baseURL: string,
    services: { name: string; startTime: string; endTime: string }[],
) {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL);
    const person = await newUserContext(browser, baseURL);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    const personId = await linkToChurch(api, church, person);
    const sound = await (await api.post(`${base}/ministries`, { data: { name: `Sound ${unique()}` } })).json();
    expect((await api.post(`${base}/ministries/${sound.id}/people`, { data: { personId } })).status()).toBe(201);
    const positionId = `implicit:${sound.id}`;
    const scheduled = [];
    for (const { name, startTime, endTime } of services) {
        const service = await (
            await api.post(`${base}/services`, {
                data: {
                    name,
                    localDate: "2030-03-14",
                    startTime,
                    endTime,
                    endsNextDay: false,
                    ministries: [{ ministryId: sound.id, positions: [{ positionId }] }],
                },
            })
        ).json();
        const path = `${base}/schedules/${service.id}/${sound.id}`;
        expect((await api.post(`${path}/assignments`, { data: { personId, positionId } })).status()).toBe(201);
        expect((await api.post(`${path}/publish`)).ok()).toBe(true);
        scheduled.push({ service, path });
    }
    return { church, administrator, person, sound, scheduled };
}

test("declaring over published Assignments offers to decline them: one unticked and kept, the other declined", async ({
    request,
    browser,
    baseURL,
}) => {
    const { administrator, person, scheduled } = await scheduledOn14March(request, browser, baseURL!, [
        { name: "Morning worship", startTime: "09:00", endTime: "10:30" },
        { name: "Evening worship", startTime: "19:00", endTime: "20:00" },
    ]);
    try {
        const page = await person.context.newPage();
        await page.goto("/settings");
        const card = page.locator("[data-slot=card]").filter({ has: page.getByText("When I can't serve", { exact: true }) });
        await card.getByRole("button", { name: "Add" }).click();
        const form = page.getByRole("dialog");
        await form.getByLabel("First day").fill("2030-03-14");
        await form.getByRole("button", { name: "Save" }).click();

        const offer = page.getByRole("dialog", { name: "You are scheduled at these times" });
        await expect(offer.getByText("Your Unavailability is saved.", { exact: false })).toBeVisible();
        await expect(offer.getByText("Morning worship · Thursday, March 14, 2030 · 9:00 AM–10:30 AM")).toBeVisible();
        await expect(offer.getByText("Evening worship · Thursday, March 14, 2030 · 7:00 PM–8:00 PM")).toBeVisible();
        await expect(offer.getByText("Awaiting your answer")).toHaveCount(2);
        const evening = offer.getByRole("checkbox", { name: /Evening worship/ });
        await expect(evening).toBeChecked();
        await evening.click();
        await expect(evening).not.toBeChecked();
        await offer.getByRole("button", { name: "Decline 1" }).click();
        await expect(page.getByText("1 Assignment declined")).toBeVisible();
        await expect(offer).toBeHidden();

        // The morning one declined through the ordinary decline, the evening one kept as it was
        const [morning, kept] = await Promise.all(
            scheduled.map(async ({ path }) => (await administrator.context.request.get(path)).json()),
        );
        expect(morning.positions[0].assignments[0].status).toBe("declined");
        expect(kept.positions[0].assignments[0].status).toBe("pending");
        // The Unavailability stays saved
        await expect(card.getByText("Thursday, March 14, 2030 · All day")).toBeVisible();
    } finally {
        await Promise.all([person.context.close(), administrator.context.close()]);
    }
});

test("the offer keeps the Assignment that could not be declined, with why, once the other one is", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator, person, scheduled } = await scheduledOn14March(request, browser, baseURL!, [
        { name: "Morning worship", startTime: "09:00", endTime: "10:30" },
        { name: "Evening worship", startTime: "19:00", endTime: "20:00" },
    ]);
    try {
        const page = await person.context.newPage();
        await page.goto("/settings");
        const card = page.locator("[data-slot=card]").filter({ has: page.getByText("When I can't serve", { exact: true }) });
        await card.getByRole("button", { name: "Add" }).click();
        const form = page.getByRole("dialog");
        await form.getByLabel("First day").fill("2030-03-14");
        await form.getByRole("button", { name: "Save" }).click();
        const offer = page.getByRole("dialog", { name: "You are scheduled at these times" });
        await expect(offer.getByRole("checkbox")).toHaveCount(2);

        // Cancelled by the Church while the person reads the offer
        const services = `/api/v1/churches/${church.id}/services`;
        expect((await administrator.context.request.post(`${services}/${scheduled[1]!.service.id}/cancel`)).ok()).toBe(true);
        await offer.getByRole("button", { name: "Decline 2" }).click();

        await expect(offer.getByRole("alert")).toHaveText("1 Assignment couldn't be declined. See why beside it, or try again.");
        const evening = offer.getByRole("checkbox");
        await expect(evening).toHaveAccessibleName(/Evening worship/);
        await expect(evening).toHaveAccessibleDescription("This Service was cancelled.");
        await expect(evening).toBeChecked();
        await expect(offer.getByRole("button", { name: "Decline 1" })).toBeFocused();
        await expectAccessible(page, { label: "the offer to decline after a refusal" });
        const morning = await (await administrator.context.request.get(scheduled[0]!.path)).json();
        expect(morning.positions[0].assignments[0].status).toBe("declined");

        await offer.getByRole("button", { name: "Keep all" }).click();
        await expect(offer).toBeHidden();
    } finally {
        await Promise.all([person.context.close(), administrator.context.close()]);
    }
});

test.describe("Unavailability API", () => {
    test("returns the affected Assignments, which the client declines one by one or together", async ({ request, browser, baseURL }) => {
        const { church, administrator, person, sound, scheduled } = await scheduledOn14March(request, browser, baseURL!, [
            { name: "Morning worship", startTime: "09:00", endTime: "10:30" },
            { name: "Evening worship", startTime: "19:00", endTime: "20:00" },
        ]);
        const api = person.context.request;
        try {
            // Mornings only: the evening Service is not covered
            const created = await api.post("/api/v1/me/unavailabilities", {
                data: { kind: "dates", startDate: "2030-03-14", startTime: "08:00", endTime: "12:00" },
            });
            expect(created.status()).toBe(201);
            const unavailability = await created.json();
            const [morning] = scheduled;
            expect(unavailability.affectedAssignments).toEqual([
                {
                    id: expect.any(String),
                    church: { id: church.id, name: church.name },
                    ministry: { id: sound.id, name: sound.name },
                    service: expect.objectContaining({ id: morning!.service.id, name: "Morning worship", localDate: "2030-03-14" }),
                    position: null,
                    status: "pending",
                    publishedAt: expect.any(String),
                },
            ]);
            const [affected] = unavailability.affectedAssignments;
            const declined = await api.post(`${morning!.path}/assignments/${affected.id}/respond`, {
                data: { response: "decline", publishedAt: affected.publishedAt },
            });
            expect(declined.status()).toBe(200);

            // Extended to the evening: only the newly covered Assignment
            const extended = await api.patch(`/api/v1/me/unavailabilities/${unavailability.id}`, {
                headers: { "If-Match": created.headers().etag! },
                data: { endTime: "21:00" },
            });
            expect(extended.status()).toBe(200);
            expect((await extended.json()).affectedAssignments).toEqual([
                expect.objectContaining({ service: expect.objectContaining({ name: "Evening worship" }) }),
            ]);

            // Several at once: what is already declined, what is declined now and what is not theirs
            const { id, publishedAt } = (await extended.json()).affectedAssignments[0];
            const unknown = crypto.randomUUID();
            const several = {
                data: {
                    assignments: [
                        { id: affected.id, publishedAt: affected.publishedAt },
                        { id, publishedAt },
                        { id: unknown, publishedAt },
                    ],
                },
            };
            const answered = await api.post("/api/v1/me/assignments/decline", several);
            expect(answered.status()).toBe(200);
            expect(await answered.json()).toEqual({
                declined: [affected.id, id],
                failed: [{ id: unknown, code: "SCHEDULE_ASSIGNMENT_NOT_FOUND", message: expect.any(String) }],
            });
            const evening = await (await administrator.context.request.get(scheduled[1]!.path)).json();
            expect(evening.positions[0].assignments[0].status).toBe("declined");
            expect((await api.post("/api/v1/me/assignments/decline", { data: { assignments: [] } })).status()).toBe(400);
            // The administrator can't decline it for them
            const other = await administrator.context.request.post("/api/v1/me/assignments/decline", several);
            expect((await other.json()).declined).toEqual([]);
        } finally {
            await Promise.all([person.context.close(), administrator.context.close()]);
        }
    });

    test("lists, creates, reads, updates and deletes your own, with ETag and If-Match", async ({ browser, baseURL }) => {
        const { context } = await newUserContext(browser, baseURL!);
        const api = context.request;

        const created = await api.post("/api/v1/me/unavailabilities", {
            data: { kind: "dates", startDate: "2030-03-14", endDate: "2030-03-16", startTime: "19:00", endTime: "21:00", reason: " Trip " },
        });
        expect(created.status()).toBe(201);
        const { affectedAssignments, ...body } = await created.json();
        // Not scheduled anywhere: nothing to offer to decline
        expect(affectedAssignments).toEqual([]);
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

test.describe("Recording an Unavailability for someone", () => {
    /** A Church run by a new administrator, with Sound led by `leader`, where Pat (no login) and Lee (a login) serve, and a member. */
    async function soundChurch(request: APIRequestContext, browser: Browser, baseURL: string) {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL);
        const api = administrator.context.request;
        const base = `/api/v1/churches/${church.id}`;
        const [leader, lee, member] = await Promise.all([
            newUserContext(browser, baseURL, {}, "Sam Sound"),
            newUserContext(browser, baseURL, {}, "Lee Login"),
            newUserContext(browser, baseURL, {}, "Max Member"),
        ]);
        const leaderId = await linkToChurch(api, church, leader);
        const leeId = await linkToChurch(api, church, lee);
        await linkToChurch(api, church, member);
        const pat = await (await api.post(`${base}/persons`, { data: { name: `Pat ${unique()}`, phone: "+254712345690" } })).json();
        const sound = await (await api.post(`${base}/ministries`, { data: { name: "Sound" } })).json();
        expect((await api.post(`${base}/ministries/${sound.id}/leaders`, { data: { personId: leaderId } })).status()).toBe(201);
        for (const personId of [pat.id, leeId]) {
            expect((await api.post(`${base}/ministries/${sound.id}/people`, { data: { personId } })).status()).toBe(201);
        }
        const close = () => Promise.all([administrator, leader, lee, member].map(({ context }) => context.close()));
        return { church, base, administrator, leader, lee, leeId, member, pat, close };
    }

    test("a leader records, edits and deletes one from the Person dialog; the person changes it from Settings", async ({
        request,
        browser,
        baseURL,
    }) => {
        const { church, base, leader, lee, leeId, member, pat, close } = await soundChurch(request, browser, baseURL!);
        try {
            const page = await leader.context.newPage();
            await page.goto(`/${church.slug}/people?person=${pat.id}&tab=unavailability`);
            const dialog = page.getByRole("dialog", { name: pat.name });
            await expect(dialog.getByRole("tab", { name: "Unavailability" })).toHaveAttribute("aria-selected", "true");
            await dialog.getByRole("button", { name: "Record" }).click();
            const form = page.getByRole("dialog", { name: `When can't ${pat.name} serve?` });
            await expect(
                form.getByText(`Recorded by the Church: it holds only in ${church.name}. Nothing is declined and nobody is told.`),
            ).toBeVisible();
            await form.getByLabel("First day").fill("2030-03-14");
            await form.getByLabel("Last day (optional)").fill("2030-03-16");
            await form.getByLabel("Reason (optional)").fill("Told me in person");
            await form.getByRole("button", { name: "Save" }).click();
            await expect(page.getByText("Unavailability saved")).toBeVisible();
            const period = "From March 14, 2030 to March 16, 2030 · All day";
            await expect(dialog.getByText(period)).toBeVisible();
            await expect(dialog.getByText(`Recorded by ${church.name}`)).toBeVisible();

            await dialog.getByRole("button", { name: `Edit ${period}` }).click();
            await form.getByLabel("Reason (optional)").fill("Family trip");
            await form.getByRole("button", { name: "Save" }).click();
            await expect(dialog.getByText("Reason: Family trip")).toBeVisible();

            await dialog.getByRole("button", { name: `Delete ${period}` }).click();
            await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
            await expect(dialog.getByText("No Unavailability yet.")).toBeVisible();

            // A member reads nothing of it
            expect((await member.context.request.get(`${base}/persons/${pat.id}/unavailabilities`)).status()).toBe(403);

            // Recorded for Lee, who sees it in Settings with where it holds, and changes it
            const recorded = await leader.context.request.post(`${base}/persons/${leeId}/unavailabilities`, {
                data: { kind: "weekly", weekday: 3, reason: "Night shift" },
            });
            expect(recorded.status()).toBe(201);
            const leePage = await lee.context.newPage();
            await leePage.goto("/settings");
            await expect(leePage.getByText(`Recorded by ${church.name}`)).toBeVisible();
            await leePage.getByRole("button", { name: "Edit Every Wednesday · All day" }).click();
            await expect(
                leePage.getByText(`Recorded by ${church.name}: it holds only there. You can change it or delete it.`),
            ).toBeVisible();
            await leePage.getByLabel("Reason (optional)").fill("Changed shift");
            await leePage.getByRole("button", { name: "Save" }).click();
            await expect(leePage.getByText("Reason: Changed shift")).toBeVisible();

            // The leader sees Lee's change, and Lee's own as the person's, read-only
            await lee.context.request.post("/api/v1/me/unavailabilities", { data: { kind: "dates", startDate: "2030-05-02" } });
            await page.goto(`/${church.slug}/people?person=${leeId}&tab=unavailability`);
            await expect(page.getByText("Reason: Changed shift")).toBeVisible();
            await expect(page.getByText("Declared by the person")).toBeVisible();
            await expect(page.getByText("Only the person edits")).toBeVisible();
            await expect(page.getByRole("dialog").getByText("2 Unavailabilities")).toBeVisible();
        } finally {
            await close();
        }
    });

    test("the Church's API: success, 400, 401, 403, 404 and 412", async ({ request, browser, baseURL, playwright }) => {
        const { base, administrator, leader, member, pat, close } = await soundChurch(request, browser, baseURL!);
        const anonymous = await playwright.request.newContext({ baseURL, ...signedOut });
        try {
            const api = administrator.context.request;
            const path = `${base}/persons/${pat.id}/unavailabilities`;
            const created = await api.post(path, { data: { kind: "dates", startDate: "2030-03-14", reason: "Surgery" } });
            expect(created.status()).toBe(201);
            const body = await created.json();
            expect(body).toMatchObject({ scope: "church", church: { id: base.split("/").at(-1) }, reason: "Surgery", editable: true });

            const listed = await (await leader.context.request.get(path)).json();
            expect(listed).toEqual({ data: [body], pagination: { page: 1, pageSize: 20, total: 1 } });
            const read = await api.get(`${path}/${body.id}`);
            expect(read.headers().etag).toBe(created.headers().etag);

            const bad = await api.post(path, { data: { kind: "dates", startDate: "2020-03-14" } });
            expect(bad.status()).toBe(400);
            expect((await bad.json()).error.code).toBe("UNAVAILABILITY_ENDED");

            expect((await anonymous.get(path)).status()).toBe(401);
            for (const response of [
                await member.context.request.get(path),
                await member.context.request.post(path, { data: { kind: "weekly", weekday: 1 } }),
            ]) {
                expect(response.status()).toBe(403);
            }
            const elsewhere = await api.get(`${base}/persons/${crypto.randomUUID()}/unavailabilities`);
            expect(elsewhere.status()).toBe(404);
            expect((await elsewhere.json()).error.code).toBe("PERSON_NOT_FOUND");

            const changed = await leader.context.request.patch(`${path}/${body.id}`, {
                data: { reason: null },
                headers: { "If-Match": created.headers().etag! },
            });
            expect(changed.status()).toBe(200);
            const stale = await api.patch(`${path}/${body.id}`, {
                data: { reason: "x" },
                headers: { "If-Match": created.headers().etag! },
            });
            expect(stale.status()).toBe(412);
            expect((await api.delete(`${path}/${body.id}`, { headers: { "If-Match": changed.headers().etag! } })).status()).toBe(204);

            // The people list counts them for who may see them
            await api.post(path, { data: { kind: "weekly", weekday: 2 } });
            const person = await (await leader.context.request.get(`${base}/persons/${pat.id}`)).json();
            expect(person.unavailabilityCount).toBe(1);
        } finally {
            await Promise.all([close(), anonymous.dispose()]);
        }
    });

    test("the exports carry the Church's ones in its block and the person's own once, at the Person level", async ({
        request,
        browser,
        baseURL,
    }) => {
        const { church, base, administrator, lee, leeId, close } = await soundChurch(request, browser, baseURL!);
        try {
            const recorded = await administrator.context.request.post(`${base}/persons/${leeId}/unavailabilities`, {
                data: { kind: "dates", startDate: "2030-03-14", reason: "Clinic visit" },
            });
            expect(recorded.status()).toBe(201);
            const own = await lee.context.request.post("/api/v1/me/unavailabilities", {
                data: { kind: "weekly", weekday: 3, reason: "Night shift" },
            });
            expect(own.status()).toBe(201);

            // The administrator's export: what this Church recorded, never the person's own
            const exported = await (await administrator.context.request.get(`${base}/persons/${leeId}/export`)).json();
            expect(exported.unavailabilities).toEqual([
                expect.objectContaining({ id: (await recorded.json()).id, kind: "dates", startDate: "2030-03-14", reason: "Clinic visit" }),
            ]);
            expect(JSON.stringify(exported)).not.toContain("Night shift");
            const adminPage = await administrator.context.newPage();
            await adminPage.goto(`/${church.slug}/people/${leeId}/export`);
            await expect(adminPage.getByRole("heading", { name: "Unavailabilities" })).toBeVisible();
            await expect(adminPage.getByText("Thursday, March 14, 2030 · All day")).toBeVisible();
            await expect(adminPage.getByText("Reason: Clinic visit")).toBeVisible();
            await expect(adminPage.getByText("Reason: Night shift")).toHaveCount(0);

            // The account export: the person's own once, the Church's in its block
            const mine = await (await lee.context.request.get("/api/v1/me/export")).json();
            expect(mine.unavailabilities).toEqual([expect.objectContaining({ kind: "weekly", weekday: 3, reason: "Night shift" })]);
            const block = mine.links.find((link: { church: { id: string } }) => link.church.id === church.id);
            expect(block.unavailabilities).toEqual([expect.objectContaining({ reason: "Clinic visit" })]);
            const page = await lee.context.newPage();
            await page.goto("/settings/export");
            const ownSection = page.getByRole("region", { name: "Your Unavailabilities" });
            await expect(ownSection.getByText("Every Wednesday · All day")).toBeVisible();
            await expect(ownSection.getByText("Reason: Night shift")).toBeVisible();
            await expect(ownSection.getByText("Reason: Clinic visit")).toHaveCount(0);
            await expect(page.getByText("Reason: Clinic visit")).toBeVisible();
        } finally {
            await close();
        }
    });
});
