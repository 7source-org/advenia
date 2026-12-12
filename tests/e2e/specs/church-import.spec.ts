import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { type APIRequestContext, type Browser, type Page, expect, test } from "@playwright/test";
import { ADMIN } from "../setup/accounts";
import { createReadKey } from "../setup/api-keys";
import { expectAccessible } from "../setup/axe";
import { churchRunByNewLogin, unique } from "../setup/churches";
import { waitForEmail } from "../setup/mailpit";

// Importing a Church (ADR 0009): the Instance administrator sends its export, opens it with its password and finds the
// Church deactivated. The source Church lives on the same Instance here, so its address is always taken. The shared admin
// imports: it never runs the Church, and every administrator created would stay and get each e-mail sent to them all.

const PASSWORD = "a long export password";
const run = promisify(execFile);

/** Makes an import that ended one in progress or one that failed. */
const become = (id: string, state: "importing" | "failed") =>
    run(process.execPath, [
        ...["--env-file-if-exists=.env", "--import", "tsx"],
        ...["tests/e2e/setup/church-import-state.ts", `${id}:${state}`],
    ]);

/** A Church and the file its administrator exported. */
async function exportedChurch(request: APIRequestContext, browser: Browser, baseURL: string) {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}/exports`;
    const { id } = await (await api.post(base, { data: { acknowledged: true, password: PASSWORD } })).json();
    await expect.poll(async () => (await (await api.get(`${base}/${id}`)).json()).status, { timeout: 30_000 }).toBe("ready");
    const file = await (await api.get(`${base}/${id}/file`)).body();
    return { church, administrator, file };
}

const upload = async (api: APIRequestContext, file: Buffer, headers = {}) =>
    api.post("/api/v1/uploads?fileName=church.advenia&purpose=churchImport", {
        headers: { "Content-Type": "application/octet-stream", ...headers },
        data: file,
    });

const finished = async (api: APIRequestContext, id: string) => {
    const read = async () => (await (await api.get(`/api/v1/church-imports/${id}`)).json()) as { status: string; churchId: string };
    await expect.poll(async () => (await read()).status, { timeout: 30_000 }).toMatch(/^(done|failed)$/);
    return read();
};

const answer = async (response: Awaited<ReturnType<APIRequestContext["get"]>>) =>
    `${response.status()} ${((await response.json()) as { error: { code: string } }).error.code}`;

async function openImport(page: Page) {
    await page.goto("/churches");
    await page.getByRole("button", { name: /^Create (Church|the first Church)$/ }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("tab", { name: "Import from another Instance" }).click();
    return dialog;
}

test("the Instance administrator imports a Church, which arrives deactivated with its history", async ({
    page,
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator, file } = await exportedChurch(request, browser, baseURL!);
    const dialog = await openImport(page);

    await expect(dialog.getByText("The import is all or nothing")).toBeVisible();
    await expect(dialog.getByText("The Church arrives deactivated")).toBeVisible();
    await expect(dialog.getByText("The .advenia file, up to 1024 MB.")).toBeVisible();
    await dialog.getByRole("button", { name: "Import Church" }).click();
    await expect(dialog.getByText("This field is required")).toHaveCount(2);
    await page.mouse.move(0, 0);
    await expectAccessible(page, { label: "Import, empty" });

    // A file that isn't an export is told at once, and another takes its place
    const input = dialog.locator('input[type="file"]');
    await input.setInputFiles({ name: "photo.advenia", mimeType: "", buffer: Buffer.from("not an export at all") });
    await expect(dialog.getByText("photo.advenia was uploaded")).toBeVisible();
    const password = dialog.getByLabel("Export password");
    await password.fill("not this password");
    await dialog.getByRole("button", { name: "Import Church" }).click();
    await expect(dialog.getByText("This file is not a Church export")).toBeVisible();
    await input.setInputFiles({ name: "central.advenia", mimeType: "", buffer: file });
    await expect(dialog.getByText("central.advenia was uploaded")).toBeVisible();

    // The password, then the address, are corrected without sending the file again
    await dialog.getByRole("button", { name: "Import Church" }).click();
    await expect(dialog.getByText("This password doesn't open the file")).toBeVisible();
    await password.fill(PASSWORD);
    await dialog.getByRole("button", { name: "Import Church" }).click();
    await expect(dialog.getByText(`The address /${church.slug} of ${church.name} is already in use`)).toBeVisible();
    await page.mouse.move(0, 0);
    await expectAccessible(page, { label: "Import, address taken" });
    const slug = `moved-${unique()}`;
    await dialog.getByLabel("New address").fill(slug);
    await dialog.getByRole("button", { name: "Import Church" }).click();
    await expect(page.getByText(`The import of ${church.name} started`)).toBeVisible();
    await expect(dialog).toHaveCount(0);

    // Told by e-mail, which leads to the Church
    const email = await waitForEmail(ADMIN.email, { subject: new RegExp(`^${church.name} was imported$`) });
    expect(email.link).toBe(`${baseURL}/${slug}`);
    expect(email.Text).not.toContain(PASSWORD);

    await page.goto(`/churches?search=${slug}`);
    await expect(page.getByRole("row", { name: new RegExp(church.name) })).toContainText("Deactivated · imported");
    await expectAccessible(page, { label: "Churches, imported" });

    // Its audit log is the source's history, told apart
    await page.goto(`/${slug}/audit-log?action=church.export.requested`);
    const entry = page.getByRole("row", { name: /church\.export\.requested/ });
    await expect(entry).toContainText("Imported");
    await expect(entry).toContainText("Login of the source Instance");
    await expect(entry).not.toContainText(administrator.user.email);
    await expectAccessible(page, { label: "Audit log, imported" });
    const { data } = await (await request.get(`/api/v1/churches?search=${slug}`)).json();
    await page.goto(`/audit-log?action=church.imported&entityId=${data[0].id}`);
    await expect(page.getByRole("row", { name: /church\.imported/ })).toContainText(ADMIN.email);

    await administrator.context.close();
});

test("the Churches page follows an import in progress and says why one failed", async ({ page, request, browser, baseURL }) => {
    const { church, administrator, file } = await exportedChurch(request, browser, baseURL!);
    const uploadId = (await (await upload(request, file)).json()).id;
    const slug = `moved-${unique()}`;
    const { id } = await (await request.post("/api/v1/church-imports", { data: { uploadId, password: PASSWORD, slug } })).json();
    await finished(request, id);

    await become(id, "importing");
    await page.goto("/churches");
    const imports = page.getByRole("status", { name: "Imports" });
    await expect(imports.getByText(`Importing ${church.name}`)).toBeVisible();
    await expect(imports.getByText("Writing the Church").first()).toBeVisible();
    await expectAccessible(page, { label: "Churches, import in progress" });

    // The page learns how it ended by itself
    await become(id, "failed");
    await expect(imports.getByText(`The import of ${church.name} failed on`)).toBeVisible({ timeout: 10_000 });
    await expect(imports.getByText(`Importing ${church.name}`)).toHaveCount(0);
    await expect(imports.getByText("The file is damaged or incomplete, and nothing was imported").first()).toBeVisible();
    await expectAccessible(page, { label: "Churches, import failed" });
    await administrator.context.close();
});

test("the API imports a Church by session: upload, start, follow, and every refusal", async ({
    page,
    request,
    browser,
    baseURL,
    playwright,
}) => {
    const { church, administrator, file } = await exportedChurch(request, browser, baseURL!);
    const api = request;
    const base = "/api/v1/church-imports";

    const uploaded = await upload(api, file);
    expect(uploaded.status()).toBe(201);
    const uploadId = (await uploaded.json()).id as string;
    const start = (data: object, client = api, headers = {}) => client.post(base, { data, headers });

    expect((await start({})).status()).toBe(400);
    expect((await start({ uploadId, password: PASSWORD, slug: "Not a slug" })).status()).toBe(400);
    expect(await answer(await start({ uploadId: "unknown", password: PASSWORD }))).toBe("400 UPLOAD_NOT_CLAIMABLE");
    expect(await answer(await start({ uploadId, password: "another password" }))).toBe("400 CHURCH_IMPORT_WRONG_PASSWORD");
    const text = (await (await upload(api, Buffer.from("not an export at all"))).json()).id;
    expect(await answer(await start({ uploadId: text, password: PASSWORD }))).toBe("400 CHURCH_IMPORT_NOT_AN_EXPORT");
    const newer = Buffer.from(file);
    newer.writeUInt16BE(99, 8);
    const tooNew = (await (await upload(api, newer)).json()).id;
    expect(await answer(await start({ uploadId: tooNew, password: PASSWORD }))).toBe("400 CHURCH_IMPORT_FORMAT_TOO_NEW");
    const taken = await start({ uploadId, password: PASSWORD });
    expect(taken.status()).toBe(409);
    expect((await taken.json()).error).toMatchObject({
        ...{ code: "CHURCH_IMPORT_SLUG_TAKEN", details: { slug: church.slug, sourceChurchName: church.name } },
    });
    expect(await answer(await start({ uploadId, password: PASSWORD, slug: "settings" }))).toBe("409 CHURCH_IMPORT_SLUG_TAKEN");

    const slug = `moved-${unique()}`;
    const started = await start({ uploadId, password: PASSWORD, slug });
    expect(started.status()).toBe(201);
    const queued = await started.json();
    expect(queued).toMatchObject({ status: "queued", sourceChurchName: church.name, slug, churchId: null, failureCode: null });
    const done = await finished(api, queued.id);
    expect(done).toMatchObject({ status: "done", slug, finishedAt: expect.any(String) });
    expect(await (await api.get(`/api/v1/churches/${done.churchId}`)).json()).toMatchObject({ name: church.name, slug, active: false });
    const listed = await (await api.get(`/api/v1/churches?search=${slug}`)).json();
    expect(listed.data).toMatchObject([{ id: done.churchId, importedAt: expect.any(String), administratorCount: 0 }]);
    const log = await (await api.get(`/api/v1/churches/${done.churchId}/audit-logs?action=church.export.requested`)).json();
    expect(log.data).toMatchObject([{ imported: true, user: null }]);

    const list = await api.get(`${base}?pageSize=100`);
    expect(list.status()).toBe(200);
    expect((await list.json()).data).toContainEqual(expect.objectContaining({ id: queued.id, status: "done" }));
    expect((await api.get(`${base}?page=0`)).status()).toBe(400);
    expect(await answer(await api.get(`${base}/unknown`))).toBe("404 CHURCH_IMPORT_NOT_FOUND");

    // The uploaded file went with the import
    await expect.poll(async () => (await api.get(`/api/v1/uploads/${uploadId}`)).status()).toBe(404);

    const anonymous = await playwright.request.newContext({ baseURL: baseURL!, storageState: { cookies: [], origins: [] } });
    const headers = { "x-api-key": await createReadKey(page) };
    const outsider = administrator.context.request;
    const valid = { uploadId, password: PASSWORD };
    for (const path of [base, `${base}/${queued.id}`]) {
        expect((await anonymous.get(path)).status()).toBe(401);
        expect(await answer(await anonymous.get(path, { headers }))).toBe("403 SESSION_REQUIRED");
        expect(await answer(await outsider.get(path))).toBe("403 FORBIDDEN");
    }
    expect((await start(valid, anonymous)).status()).toBe(401);
    expect(await answer(await start(valid, anonymous, headers))).toBe("403 SESSION_REQUIRED");
    expect(await answer(await start(valid, outsider))).toBe("403 FORBIDDEN");
    expect((await upload(anonymous, file)).status()).toBe(401);
    expect(await answer(await upload(outsider, file))).toBe("403 FORBIDDEN");
    expect((await upload(anonymous, file, headers)).status()).toBe(403);
    await anonymous.dispose();
    await administrator.context.close();
});

test("a Church export may be larger than any other upload", async ({ request }) => {
    const file = Buffer.alloc(13 * 1024 * 1024);
    const path = "/api/v1/uploads?fileName=large.bin";
    expect((await request.post(path, { data: file })).status()).toBe(413);
    const accepted = await request.post(`${path}&purpose=churchImport`, { data: file });
    expect(accepted.status()).toBe(201);
    expect((await request.delete(`/api/v1/uploads/${(await accepted.json()).id}`)).status()).toBe(204);
});
