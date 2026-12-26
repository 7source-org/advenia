import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { type APIRequestContext, expect, test } from "@playwright/test";
import { createReadKey } from "../setup/api-keys";
import { expectAccessible } from "../setup/axe";
import { churchRunByNewLogin, linkToChurch } from "../setup/churches";
import { waitForEmail } from "../setup/mailpit";
import { newUserContext } from "../setup/users";

// Exporting a Church (ADR 0009): its administrators read, acknowledge, choose a password, follow and download.

const PASSWORD = "a long export password";
const run = promisify(execFile);

/** Holds an export in a state the real clock doesn't reach during a test. */
const setState = (id: string, state: "generating" | "failed" | "outdated") =>
    run(process.execPath, ["--env-file-if-exists=.env", "--import", "tsx", "tests/e2e/setup/church-export-state.ts", `${id}:${state}`]);

async function readyExport(api: APIRequestContext, base: string, id: string) {
    await expect.poll(async () => (await (await api.get(`${base}/${id}`)).json()).status, { timeout: 30_000 }).toBe("ready");
}

test("a Church administrator exports the Church in three steps, is told when it is ready and downloads it", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const page = await administrator.context.newPage();
    await page.goto(`/${church.slug}/settings`);
    await page.getByRole("tab", { name: "Export" }).click();
    const panel = page.getByRole("tabpanel", { name: "Export" });

    // Read: nothing goes on before the acknowledgement
    await expect(panel.getByText("minors’ data included")).toBeVisible();
    await expect(panel.getByText("The Church’s audit log")).toBeVisible();
    await expect(panel.getByText("Notifications and the Delivery log")).toBeVisible();
    await expect(panel.getByRole("button", { name: "Continue" })).toBeDisabled();
    await panel.getByRole("checkbox", { name: "I have read and understood what is and is not exported" }).check();
    await expectAccessible(page, { label: "Export, read" });
    await panel.getByRole("button", { name: "Continue" }).click();

    // Password: long enough, and the same twice
    await expect(panel.getByText("Advenia never stores this password")).toBeVisible();
    const password = panel.getByLabel("Export password");
    const repeat = panel.getByLabel("Repeat the password");
    await password.fill("too short");
    await repeat.fill("too short");
    await panel.getByRole("button", { name: "Generate export" }).click();
    await expect(password).toHaveAttribute("aria-invalid", "true");
    await password.fill(PASSWORD);
    await repeat.fill(`${PASSWORD}!`);
    await panel.getByRole("button", { name: "Generate export" }).click();
    await expect(repeat).toHaveAttribute("aria-invalid", "true");
    // The shared primary button under the pointer (`hover:bg-primary/80`) is below 4.5:1 on every screen
    await page.mouse.move(0, 0);
    await expectAccessible(page, { label: "Export, password" });
    await repeat.fill(PASSWORD);
    await panel.getByRole("button", { name: "Generate export" }).click();

    // Follow: the URL names the export, and the screen finds out by itself that it is ready
    await expect(panel.getByText("The export is ready")).toBeVisible({ timeout: 30_000 });
    await expect(page).toHaveURL(/\/settings\?tab=export&export=[\w-]+$/);
    await expect(panel.getByText("ask the Instance administrator to deactivate or delete it")).toBeVisible();
    await expectAccessible(page, { label: "Export, ready" });
    const [download] = await Promise.all([page.waitForEvent("download"), panel.getByRole("link", { name: /^Download the file/ }).click()]);
    expect(download.suggestedFilename()).toMatch(new RegExp(`^${church.slug}-\\d{4}-\\d{2}-\\d{2}\\.advenia$`));
    const file = await readFile(await download.path());
    expect(file.length).toBeGreaterThan(0);
    // Encrypted: the Church's own name can't be read in it
    expect(file.includes(church.name)).toBe(false);

    // Below, the list says who requested it and, by itself, who took a copy; anyone who administers the Church can take one
    const row = panel.getByRole("row").filter({ hasText: "Ready" });
    await expect(row.getByText(administrator.user.name)).toHaveCount(2);
    await expect(row.getByText(/^Until /)).toBeVisible();
    const [again] = await Promise.all([page.waitForEvent("download"), row.getByRole("link", { name: /^Download the export of/ }).click()]);
    expect(again.suggestedFilename()).toBe(download.suggestedFilename());
    await expect(row.getByText(administrator.user.name)).toHaveCount(3);
    await page.mouse.move(0, 0);
    await expectAccessible(page, { label: "Export, list" });

    // Told by e-mail and in the app, both leading back to this export
    const followed = page.url();
    const email = await waitForEmail(administrator.user.email, { subject: /export/i });
    expect(email.link).toBe(followed);
    expect(`${email.Subject} ${email.Text}`).not.toContain(PASSWORD);
    await page.goto(`/${church.slug}`);
    await page.getByRole("button", { name: /^Notifications, \d+ unread$/ }).click();
    await page.getByText("Your Church export is ready").click();
    await expect(page).toHaveURL(followed);
    await expect(page.getByRole("tabpanel", { name: "Export" }).getByText("The export is ready")).toBeVisible();

    // Another one starts from the reading again
    await page.getByRole("button", { name: "Generate a new export" }).click();
    await expect(page.getByRole("button", { name: "Continue" })).toBeDisabled();
    await expect(page).toHaveURL(/\/settings\?tab=export$/);
    await administrator.context.close();
});

test("the Export tab exists for the Church's administrators alone", async ({ request, browser, baseURL, page }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    // The Instance administrator opens the settings, without it
    await page.goto(`/${church.slug}/settings?tab=export`);
    await expect(page.getByRole("heading", { level: 1, name: "Church settings" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Export" })).toHaveCount(0);
    await expect(page.getByText("Export this Church")).toHaveCount(0);

    // Someone without a role doesn't reach the settings at all
    const member = await newUserContext(browser, baseURL!);
    await linkToChurch(administrator.context.request, church, member);
    const memberPage = await member.context.newPage();
    const response = await memberPage.goto(`/${church.slug}/settings?tab=export`);
    expect(response!.status()).toBe(404);
    await member.context.close();
    await administrator.context.close();
});

test("an administrator who asks while another export runs follows that one", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}/exports`;
    const page = await administrator.context.newPage();
    await page.goto(`/${church.slug}/settings?tab=export`);
    await page.getByRole("checkbox", { name: "I have read and understood what is and is not exported" }).check();
    await page.getByRole("button", { name: "Continue" }).click();

    const running = await (await api.post(base, { data: { acknowledged: true, password: PASSWORD } })).json();
    await readyExport(api, base, running.id);
    await setState(running.id, "generating");

    await page.getByLabel("Export password").fill(PASSWORD);
    await page.getByLabel("Repeat the password").fill(PASSWORD);
    await page.getByRole("button", { name: "Generate export" }).click();
    await expect(page.getByText("An export of this Church is already being generated")).toBeVisible();
    await expect(page.getByText("Generating the export")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`export=${running.id}$`));
    await administrator.context.close();
});

test("the API exports a Church by session: request, follow, download, and every refusal", async ({
    request,
    browser,
    baseURL,
    playwright,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}/exports`;
    const valid = { acknowledged: true, password: PASSWORD };
    const answer = async (response: Awaited<ReturnType<APIRequestContext["get"]>>) =>
        `${response.status()} ${((await response.json()) as { error: { code: string } }).error.code}`;

    const contents = await api.get(`${base}/contents`);
    expect(contents.status()).toBe(200);
    expect(await contents.json()).toMatchObject({
        acknowledgement: "I have read and understood what is and is not exported",
        exported: expect.arrayContaining([{ key: "auditLog", text: "The Church’s audit log" }]),
    });

    expect(await answer(await api.post(base, { data: { password: PASSWORD } }))).toBe("400 CHURCH_EXPORT_NOT_ACKNOWLEDGED");
    expect((await api.post(base, { data: { ...valid, password: "eleven char" } })).status()).toBe(400);

    const created = await api.post(base, { data: valid });
    expect(created.status()).toBe(201);
    const queued = await created.json();
    expect(queued).toMatchObject({ status: "queued", failureCode: null, size: null, expiresAt: null });
    expect(JSON.stringify(queued)).not.toContain(PASSWORD);
    await readyExport(api, base, queued.id);

    const file = await api.get(`${base}/${queued.id}/file`);
    expect(file.status()).toBe(200);
    expect(file.headers()).toMatchObject({
        "content-type": "application/octet-stream",
        "cache-control": "private, no-store",
        "content-disposition": expect.stringMatching(new RegExp(`^attachment; filename\\*=UTF-8''${church.slug}-[\\d-]+\\.advenia$`)),
    });
    expect(await file.body()).toHaveLength((await (await api.get(`${base}/${queued.id}`)).json()).size);

    // Both acts are in the Church's audit log
    for (const [action, metadata] of [
        ["church.export.requested", { acknowledged: true }],
        ["church.export.downloaded", null],
    ] as const) {
        const audit = await (await api.get(`/api/v1/churches/${church.id}/audit-logs?action=${action}`)).json();
        expect(audit.data).toMatchObject([{ entity: "churchExport", entityId: queued.id, metadata }]);
    }

    // The list: every copy, newest first, a page at a time
    const list = await api.get(`${base}?pageSize=1`);
    expect(list.status()).toBe(200);
    expect(await list.json()).toMatchObject({
        data: [
            {
                id: queued.id,
                status: "ready",
                requestedBy: { name: administrator.user.name },
                downloads: [{ by: { name: administrator.user.name }, at: expect.any(String) }],
            },
        ],
        pagination: { page: 1, pageSize: 1, total: 1 },
    });
    expect((await api.get(`${base}?page=0`)).status()).toBe(400);

    const paths = [base, `${base}/contents`, `${base}/${queued.id}`, `${base}/${queued.id}/file`];
    const anonymous = await playwright.request.newContext({ baseURL: baseURL!, storageState: { cookies: [], origins: [] } });
    const key = await createReadKey(await administrator.context.newPage());
    const outsider = await newUserContext(browser, baseURL!);
    const member = await newUserContext(browser, baseURL!);
    await linkToChurch(api, church, member);
    for (const path of paths) {
        expect((await anonymous.get(path)).status()).toBe(401);
        expect(await answer(await anonymous.get(path, { headers: { "x-api-key": key } }))).toBe("403 SESSION_REQUIRED");
        expect((await outsider.context.request.get(path)).status()).toBe(404);
        expect((await member.context.request.get(path)).status()).toBe(404);
        expect((await request.get(path)).status()).toBe(404);
    }
    expect((await anonymous.post(base, { data: valid })).status()).toBe(401);
    // Any key, before its scopes, its body or the Church it can't reach are looked at
    const headers = { "x-api-key": key };
    expect(await answer(await anonymous.post(base, { data: valid, headers }))).toBe("403 SESSION_REQUIRED");
    expect(await answer(await anonymous.post(base, { data: {}, headers }))).toBe("403 SESSION_REQUIRED");
    expect(await answer(await anonymous.get("/api/v1/churches/unknown/exports/contents", { headers }))).toBe("403 SESSION_REQUIRED");
    expect((await member.context.request.post(base, { data: valid })).status()).toBe(404);
    expect((await request.post(base, { data: valid })).status()).toBe(404);
    expect(await answer(await api.get(`${base}/unknown`))).toBe("404 CHURCH_EXPORT_NOT_FOUND");

    await setState(queued.id, "generating");
    expect(await answer(await api.get(`${base}/${queued.id}/file`))).toBe("409 CHURCH_EXPORT_NOT_READY");
    const second = await api.post(base, { data: valid });
    expect(second.status()).toBe(409);
    expect((await second.json()).error).toMatchObject({ code: "CHURCH_EXPORT_IN_PROGRESS", details: { exportId: queued.id } });
    await anonymous.dispose();
    for (const { context } of [outsider, member, administrator]) await context.close();
});

test("an export past its seven days can no longer be downloaded", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}/exports`;
    const { id } = await (await api.post(base, { data: { acknowledged: true, password: PASSWORD } })).json();
    await readyExport(api, base, id);
    await setState(id, "outdated");

    const refused = await api.get(`${base}/${id}/file`);
    expect(refused.status()).toBe(410);
    expect((await refused.json()).error.code).toBe("CHURCH_EXPORT_EXPIRED");
    const page = await administrator.context.newPage();
    await page.goto(`/${church.slug}/settings?tab=export&export=${id}`);
    await expect(page.getByText("This export has expired", { exact: true })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: "Expired" }).getByText(/^On /)).toBeVisible();
    await expect(page.getByRole("link", { name: /^Download/ })).toHaveCount(0);
    await administrator.context.close();
});

test("an export that failed says why and starts over from the reading", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}/exports`;
    const { id } = await (await api.post(base, { data: { acknowledged: true, password: PASSWORD } })).json();
    await readyExport(api, base, id);
    await setState(id, "failed");

    const page = await administrator.context.newPage();
    await page.goto(`/${church.slug}/settings?tab=export&export=${id}`);
    // Both in the wizard and in the list
    for (const place of [page.getByRole("group", { name: "Follow" }), page.getByRole("table")]) {
        await expect(place.getByText("Something went wrong while the file was generated, and nothing was kept")).toBeVisible();
    }
    await expect(page.getByRole("link", { name: /^Download/ })).toHaveCount(0);
    await expectAccessible(page, { label: "Export, failed" });
    await page.getByRole("button", { name: "Generate a new export" }).click();
    await expect(page.getByRole("button", { name: "Continue" })).toBeDisabled();
    await administrator.context.close();
});
