import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { type APIRequestContext, type Browser, type Page, expect, test } from "@playwright/test";
import { ADMIN } from "../setup/accounts";
import { createReadKey } from "../setup/api-keys";
import { expectAccessible } from "../setup/axe";
import { acceptInvitationFrom, churchRunByNewLogin, createChurchRunBy, linkToChurch, unique } from "../setup/churches";
import { countEmails, waitForEmail } from "../setup/mailpit";
import { newUserContext } from "../setup/users";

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
    return { church, administrator, file: await exportOf(administrator.context.request, church.id) };
}

/** The file one of the Church's administrators (`api`) exports. */
async function exportOf(api: APIRequestContext, churchId: string) {
    const base = `/api/v1/churches/${churchId}/exports`;
    const { id } = await (await api.post(base, { data: { acknowledged: true, password: PASSWORD } })).json();
    await expect.poll(async () => (await (await api.get(`${base}/${id}`)).json()).status, { timeout: 30_000 }).toBe("ready");
    return (await api.get(`${base}/${id}/file`)).body();
}

/**
 * A Church renamed `Moved ...` (so its Invitations are told from those it sent before), with a second login and someone
 * asked for Consent, and the same Church imported under another address.
 */
async function movedChurch(request: APIRequestContext, browser: Browser, baseURL: string) {
    const administrator = await newUserContext(browser, baseURL);
    const member = await newUserContext(browser, baseURL);
    const name = `Moved ${unique()}`;
    const consentEmail = `pending-${unique()}@example.com`;
    const source = await createChurchRunBy(request, administrator);
    const api = administrator.context.request;
    await linkToChurch(api, source, member);
    const dataProtectionContact = { name: "Privacy desk", email: "privacy@example.com" };
    expect((await api.patch(`/api/v1/churches/${source.id}`, { data: { name, dataProtectionContact } })).ok()).toBe(true);
    expect((await api.post(`/api/v1/churches/${source.id}/privacy-notice/publish`, { data: {} })).ok()).toBe(true);
    const asked = await api.post(`/api/v1/churches/${source.id}/persons`, { data: { name: "Asked Before", email: consentEmail } });
    expect((await asked.json()).consent.state).toBe("pending");
    const oldRequest = await waitForEmail(consentEmail, { subject: /your consent/ });

    const uploadId = (await (await upload(request, await exportOf(api, source.id))).json()).id;
    const slug = `moved-${unique()}`;
    const { id } = await (await request.post("/api/v1/church-imports", { data: { uploadId, password: PASSWORD, slug } })).json();
    const { churchId } = await finished(request, id);
    return { church: { id: churchId, name, slug }, administrator, member, consentEmail, oldRequest };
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
    await expect(dialog.getByRole("button", { name: "Choose file" })).toBeFocused();
    await input.setInputFiles({ name: "central.advenia", mimeType: "", buffer: file });
    await expect(dialog.getByText("central.advenia was uploaded")).toBeVisible();

    // The password, then the address, are corrected without sending the file again
    await dialog.getByRole("button", { name: "Import Church" }).click();
    await expect(dialog.getByText("This password doesn’t open the file")).toBeVisible();
    await password.fill(PASSWORD);
    await dialog.getByRole("button", { name: "Import Church" }).click();
    await expect(dialog.getByText(`The address /${church.slug} of ${church.name} is already in use`)).toBeVisible();
    await expect(dialog.getByLabel("New address")).toBeFocused();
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

test("activating an imported Church invites its administrators, who bring everyone else back", async ({
    page,
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator, member, consentEmail, oldRequest } = await movedChurch(request, browser, baseURL!);
    const invited = new RegExp(`^${church.name} invited you to`);
    expect(await countEmails(administrator.user.email, invited)).toBe(0);

    await page.goto(`/churches?search=${church.slug}`);
    await page.getByRole("button", { name: `Actions for ${church.name}` }).click();
    await page.getByRole("menuitem", { name: "Activate and invite administrators" }).click();
    await expect(
        page.getByText(`${church.name} activated; those who were its administrators and have an e-mail were invited`),
    ).toBeVisible();
    // From then on it is activated as any other
    await page.getByRole("button", { name: `Actions for ${church.name}` }).click();
    await expect(page.getByRole("menuitem", { name: "Deactivate" })).toBeVisible();
    await page.keyboard.press("Escape");

    // The administrator joins from the login they already have here, and the Church is theirs again
    const { personId } = await acceptInvitationFrom(church, administrator);
    expect(await countEmails(member.user.email, invited)).toBe(0);
    const own = await administrator.context.newPage();
    await own.goto(`/${church.slug}/people?filter=invitation`);
    await expect(own.getByText("Invitation not sent")).toBeVisible();
    const everyone = own.getByRole("region", { name: "Invite everyone who had a login" });
    await expect(everyone.getByText("1 person had a login or an invitation before the Church was imported")).toBeVisible();
    await expectAccessible(own, { label: "People, not invited yet" });
    await own
        .getByRole("row", { name: new RegExp(member.user.email) })
        .getByRole("link", { name: member.user.name })
        .click();
    const dialog = own.getByRole("dialog");
    await dialog.getByRole("tab", { name: "Access" }).click();
    await expect(dialog.getByText("Not sent yet")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Send invitation" })).toBeVisible();
    await expectAccessible(own, { label: "Access, invitation not sent" });
    // It outlives a corrected e-mail, but not a cleared one
    await dialog.getByRole("button", { name: "Edit", exact: true }).click();
    const edit = own.getByRole("dialog", { name: `Edit ${member.user.name}` });
    await edit.getByLabel("E-mail").fill("corrected@example.com");
    await expect(edit.getByRole("alert")).toHaveCount(0);
    await edit.getByLabel("E-mail").fill("");
    await expect(edit.getByRole("alert")).toContainText("loses the invitation that hasn’t been sent yet");
    await own.goto(`/${church.slug}/people`);

    await everyone.getByRole("button", { name: "Invite everyone who had a login" }).click();
    const confirm = own.getByRole("alertdialog");
    await expect(confirm.getByText("Each receives an e-mail with a link")).toBeVisible();
    await expectAccessible(own, { label: "Invite everyone, confirmation" });
    await confirm.getByRole("button", { name: "Send invitations" }).click();
    await expect(own.getByText("1 invitation on its way")).toBeVisible();
    expect((await acceptInvitationFrom(church, member)).personId).not.toBe(personId);
    await own.reload();
    await expect(own.getByRole("heading", { name: "People", exact: true })).toBeVisible();
    await expect(everyone).toHaveCount(0);

    // The request made at the source opens nothing here; the one resent does
    await own.goto(`/${church.slug}/settings`);
    const require = own.getByRole("checkbox", { name: "Require consent", exact: true });
    if (await require.isChecked()) {
        await require.click();
        await own.getByRole("button", { name: "Save consent setting" }).click();
    }
    // Who was asked before waits for a link that works, whether or not the Church still requires Consent
    await expect(own.getByRole("button", { name: "Send to all pending" })).toHaveCount(0);
    await own.getByRole("button", { name: "Resend pending requests" }).click();
    await own.getByRole("alertdialog", { name: "Send a new link to 1 person?" }).getByRole("button", { name: "Send requests" }).click();
    await expect(own.getByText("1 consent request queued", { exact: true })).toBeVisible();
    await expect
        .poll(async () => (await waitForEmail(consentEmail, { subject: /your consent/ })).link, { timeout: 20_000 })
        .not.toBe(oldRequest.link);
    const { link } = await waitForEmail(consentEmail, { subject: /your consent/ });
    const token = new URL(link!).pathname.split("/").at(-1)!;
    const consent = await (await request.get(`/api/v1/consent/${token}`)).json();
    expect(consent.notice.church.id).toBe(church.id);

    await administrator.context.close();
    await member.context.close();
});

test("the API brings people back to an imported Church, for its administrators by session alone", async ({
    request,
    browser,
    baseURL,
    playwright,
}) => {
    const { church, administrator, member } = await movedChurch(request, browser, baseURL!);
    const base = `/api/v1/churches/${church.id}`;
    const [unsent, send, resend] = [`${base}/invitations/unsent`, `${base}/invitations/send-unsent`, `${base}/consent-requests/resend`];
    const own = administrator.context.request;

    const activated = await request.patch(base, { data: { active: true } });
    expect(activated.status()).toBe(200);
    const { data } = await (await request.get(`/api/v1/churches?search=${church.slug}`)).json();
    expect(data).toMatchObject([{ active: true, importedAt: expect.any(String), importActivatedAt: expect.any(String) }]);

    // Until they accept, they are out of the Church, as is who was only a member
    expect(await answer(await own.get(unsent))).toBe("404 CHURCH_NOT_FOUND");
    await acceptInvitationFrom(church, administrator);
    const listed = await (await own.get(`${base}/persons?filter=invitation`)).json();
    expect(listed.data).toMatchObject([{ name: member.user.name, invitation: { state: "pending", sentAt: null, expiresAt: null } }]);

    const anonymous = await playwright.request.newContext({ baseURL: baseURL!, storageState: { cookies: [], origins: [] } });
    const keyPage = await administrator.context.newPage();
    const headers = { "x-api-key": await createReadKey(keyPage) };
    const calls = [
        (client: APIRequestContext, options = {}) => client.get(unsent, options),
        (client: APIRequestContext, options = {}) => client.post(send, options),
        (client: APIRequestContext, options = {}) => client.post(resend, options),
    ];
    for (const call of calls) {
        expect((await call(anonymous)).status()).toBe(401);
        expect((await call(anonymous, { headers })).status()).toBe(403);
        // The Instance administrator doesn't run it; the member is out of it
        expect(await answer(await call(request))).toBe("403 FORBIDDEN");
        expect(await answer(await call(member.context.request))).toBe("404 CHURCH_NOT_FOUND");
    }

    expect(await (await own.get(unsent)).json()).toEqual({ count: 1 });
    const sent = await own.post(send);
    expect(sent.status()).toBe(202);
    expect(await sent.json()).toEqual({ count: 1 });
    await acceptInvitationFrom(church, member);
    expect(await (await own.get(unsent)).json()).toEqual({ count: 0 });
    expect(await (await own.post(send)).json()).toEqual({ count: 0 });
    const resent = await own.post(resend);
    expect(resent.status()).toBe(202);
    expect(await resent.json()).toEqual({ count: 1 });

    await anonymous.dispose();
    await administrator.context.close();
    await member.context.close();
});

test("a Church export may be larger than any other upload", async ({ request }) => {
    const file = Buffer.alloc(13 * 1024 * 1024);
    const path = "/api/v1/uploads?fileName=large.bin";
    expect((await request.post(path, { data: file })).status()).toBe(413);
    const accepted = await request.post(`${path}&purpose=churchImport`, { data: file });
    expect(accepted.status()).toBe(201);
    expect((await request.delete(`/api/v1/uploads/${(await accepted.json()).id}`)).status()).toBe(204);
});
