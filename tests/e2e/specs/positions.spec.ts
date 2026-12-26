import { expect, test } from "@playwright/test";
import { churchRunByNewLogin, kenyaChurch, linkToChurch, unique } from "../setup/churches";
import { newUserContext } from "../setup/users";

const keyboard = { name: "Keyboard", defaultCoverage: 2 };

test("a Ministry leader manages Positions only in the Ministry they lead", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const leader = await newUserContext(browser, baseURL!);
    const api = administrator.context.request;
    const root = `/api/v1/churches/${church.id}/ministries`;
    try {
        const personId = await linkToChurch(api, church, leader);
        const music = await (await api.post(root, { data: { name: "Music" } })).json();
        const sound = await (await api.post(root, { data: { name: "Sound" } })).json();
        expect((await api.post(`${root}/${music.id}/leaders`, { data: { personId } })).status()).toBe(201);

        const page = await leader.context.newPage();
        const url = `/${church.slug}/ministries`;
        await page.goto(`${url}/${sound.id}`);
        await expect(page.getByRole("heading", { name: "Positions" })).toBeVisible();
        await expect(page.getByRole("button", { name: "New Position" })).toHaveCount(0);

        await page.goto(`${url}/${music.id}`);
        const positions = page.getByRole("region", { name: "Positions" });
        await expect(positions.getByRole("cell", { name: "General" })).toBeVisible();
        await positions.getByRole("button", { name: "New Position" }).click();
        const dialog = page.getByRole("dialog");
        await dialog.getByLabel("Name").fill(keyboard.name);
        await dialog.getByLabel("Default coverage").fill(String(keyboard.defaultCoverage));
        await dialog.getByRole("button", { name: "Create Position" }).click();
        await expect(positions.getByRole("cell", { name: "Keyboard", exact: true })).toBeVisible();
        await expect(positions.getByRole("cell", { name: "General" })).toHaveCount(0);

        const edit = positions.getByRole("button", { name: "Edit Position" });
        await edit.click();
        await dialog.press("Escape");
        await expect(edit).toBeFocused();
        await edit.click();
        await dialog.getByLabel("Name").fill("Piano");
        await dialog.getByRole("button", { name: "Save changes" }).click();
        await expect(positions.getByRole("cell", { name: "Piano", exact: true })).toBeVisible();
        await expect(edit).toBeFocused();
        await positions.getByRole("button", { name: "Archive Position Piano" }).click();
        await page.getByRole("alertdialog").getByRole("button", { name: "Archive Position" }).click();
        await expect(positions.getByRole("cell", { name: "General" })).toBeVisible();
        // The row went away with its button
        await expect(positions.getByRole("heading", { name: "Positions" })).toBeFocused();
    } finally {
        await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
        await Promise.all([administrator.context.close(), leader.context.close()]);
    }
});

test("the versioned Positions API preserves archived identity and protects updates with If-Match", async ({
    request,
    browser,
    baseURL,
    playwright,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const leader = await newUserContext(browser, baseURL!);
    const api = administrator.context.request;
    const root = `/api/v1/churches/${church.id}/ministries`;
    const signedOut = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const other = await (await request.post("/api/v1/churches", { data: kenyaChurch(unique()) })).json();
    try {
        const personId = await linkToChurch(api, church, leader);
        const music = await (await api.post(root, { data: { name: "Music" } })).json();
        const sound = await (await api.post(root, { data: { name: "Sound" } })).json();
        expect((await api.post(`${root}/${music.id}/leaders`, { data: { personId } })).status()).toBe(201);
        const own = `${root}/${music.id}/positions`;
        const another = `${root}/${sound.id}/positions`;
        const leaderApi = leader.context.request;
        expect((await signedOut.get(own)).status()).toBe(401);
        expect((await leaderApi.post(own, { data: { ...keyboard, defaultCoverage: 0 } })).status()).toBe(400);
        expect((await leaderApi.post(own, { data: "{", headers: { "Content-Type": "application/json" } })).status()).toBe(400);
        expect((await leaderApi.get(`/api/v1/churches/${other.id}/ministries/${music.id}/positions`)).status()).toBe(404);
        expect((await leaderApi.post(another, { data: keyboard })).status()).toBe(403);
        const created = await leaderApi.post(own, { data: keyboard });
        expect(created.status()).toBe(201);
        const position = (await created.json()) as { id: string };
        const item = `${own}/${position.id}`;
        expect((await leaderApi.post(own, { data: { ...keyboard, name: "  KEYBOARD " } })).status()).toBe(409);
        expect((await leaderApi.get(`${another}/${position.id}`)).status()).toBe(404);

        const firstVersion = created.headers().etag;
        const changed = await api.patch(item, { data: { defaultCoverage: 4 }, headers: { "If-Match": firstVersion } });
        expect(changed.status()).toBe(200);
        expect((await leaderApi.patch(item, { data: { name: "Keys" }, headers: { "If-Match": firstVersion } })).status()).toBe(412);
        expect((await leaderApi.post(`${item}/archive`, { headers: { "If-Match": firstVersion } })).status()).toBe(412);
        const archived = await leaderApi.post(`${item}/archive`, { headers: { "If-Match": changed.headers().etag } });
        expect(archived.status()).toBe(200);
        expect(await (await api.get(item)).json()).toMatchObject({ name: "Keyboard", defaultCoverage: 4, archivedAt: expect.any(String) });
        expect(await (await api.get(own)).json()).toMatchObject({ data: [{ implicit: true, defaultCoverage: 1 }] });
        expect((await leaderApi.post(own, { data: keyboard })).status()).toBe(201);
        expect((await request.post(another, { data: keyboard })).status()).toBe(403);
    } finally {
        await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
        await request.delete(`/api/v1/churches/${other.id}`, { data: { name: other.name } });
        await Promise.all([administrator.context.close(), leader.context.close(), signedOut.dispose()]);
    }
});

test("Position changes flag unavailable future selections for review, update inherited targets and can be resolved", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    const page = await administrator.context.newPage();
    try {
        const sound = await (await api.post(`${base}/ministries`, { data: { name: "Sound" } })).json();
        const created = await api.post(`${base}/services`, {
            data: {
                name: "Youth worship",
                localDate: "2028-02-12",
                startTime: "17:00",
                endTime: "18:30",
                endsNextDay: false,
                ministries: [{ ministryId: sound.id, positions: [{ positionId: `implicit:${sound.id}` }] }],
            },
        });
        expect(created.status()).toBe(201);
        const service = await created.json();
        expect(service.planStatus).toBe("ready");

        // Creating the first explicit Position supersedes the implicit Position and marks the future Service for review.
        const posResponse = await api.post(`${base}/ministries/${sound.id}/positions`, {
            data: { name: "Projection", defaultCoverage: 2 },
        });
        expect(posResponse.status()).toBe(201);
        const projection = await posResponse.json();

        const stale = await api.patch(`${base}/services/${service.id}`, {
            data: { name: "Youth worship updated" },
            headers: { "If-Match": created.headers().etag },
        });
        expect(stale.status()).toBe(412);
        const flaggedApi = await (await api.get(`${base}/services/${service.id}`)).json();
        expect(flaggedApi.planStatus).toBe("needsReview");
        expect(flaggedApi.ministries[0].needsReview).toBe(true);
        expect(flaggedApi.ministries[0].positions[0]).toMatchObject({ implicit: true, needsReview: true });

        await page.goto(`/${church.slug}/services?month=2028-02`);
        const item = page.getByRole("region", { name: "Services this month" }).getByRole("listitem").filter({ hasText: "Youth worship" });
        await expect(item.getByText("Plan needs review")).toBeVisible();
        await expect(item).toContainText("General (1 — review)");

        // Replace the superseded implicit Position with Projection.
        await item.getByRole("button", { name: "Edit Youth worship", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "Edit Youth worship" });
        await expect(dialog.getByText("Replaced")).toBeVisible();
        await dialog.getByRole("checkbox", { name: "Projection" }).check();
        await dialog.getByRole("checkbox", { name: "General" }).uncheck();
        await dialog.getByRole("button", { name: "Save changes" }).click();
        await expect(dialog).toBeHidden();

        await expect(item.getByText("Plan needs review")).toHaveCount(0);
        await expect(item).toContainText("Projection (2)");

        // Updating Projection's default target propagates to the Service inheriting it.
        const updatedPos = await api.patch(`${base}/ministries/${sound.id}/positions/${projection.id}`, {
            data: { defaultCoverage: 4 },
            headers: { "If-Match": posResponse.headers().etag },
        });
        expect(updatedPos.status()).toBe(200);
        await page.reload();
        await expect(item).toContainText("Projection (4)");

        // Archiving Projection (the last explicit Position) flags the Service for review and makes General selectable again.
        const archived = await api.post(`${base}/ministries/${sound.id}/positions/${projection.id}/archive`, {
            headers: { "If-Match": updatedPos.headers().etag },
        });
        expect(archived.status()).toBe(200);
        await page.reload();
        await expect(item.getByText("Plan needs review")).toBeVisible();
        await expect(item).toContainText("Projection (4 — review)");

        await item.getByRole("button", { name: "Edit Youth worship", exact: true }).click();
        await expect(dialog.getByText("Archived")).toBeVisible();
        await dialog.press("Escape");
        await expect(dialog).toBeHidden();

        const resolved = await api.patch(`${base}/services/${service.id}`, {
            data: { ministries: [{ ministryId: sound.id, positions: [{ positionId: `implicit:${sound.id}` }] }] },
        });
        expect(resolved.status()).toBe(200);
        expect((await resolved.json()).planStatus).toBe("ready");
        await page.reload();

        await expect(item.getByText("Plan needs review")).toHaveCount(0);
        await expect(item).toContainText("General (1)");
        expect((await (await api.get(`${base}/services/${service.id}`)).json()).planStatus).toBe("ready");
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await administrator.context.close();
    }
});
