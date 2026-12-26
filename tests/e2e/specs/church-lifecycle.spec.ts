import { expect, test } from "@playwright/test";
import { createChurchRunBy, kenyaChurch, unique } from "../setup/churches";
import { newUserContext } from "../setup/users";

const signedOut = { storageState: { cookies: [], origins: [] } };

test.describe("Church lifecycle (UI)", () => {
    test("deactivating hides a Church from its people; reactivating brings it back", async ({ page, request, browser, baseURL }) => {
        const member = await newUserContext(browser, baseURL!);
        const church = await createChurchRunBy(request, member);
        const memberPage = await member.context.newPage();
        await memberPage.goto("/");
        await expect(memberPage).toHaveURL(`/${church.slug}`);

        await page.goto(`/churches?search=${church.slug}`);
        const row = page.getByRole("row", { name: new RegExp(church.name) });
        await row.getByRole("button", { name: `Actions for ${church.name}` }).click();
        await page.getByRole("menuitem", { name: "Deactivate" }).click();
        await page.getByRole("alertdialog").getByRole("button", { name: "Deactivate" }).click();
        await expect(page.getByText(`${church.name} deactivated`)).toBeVisible();
        await expect(row).toContainText("Inactive");

        expect((await memberPage.goto(`/${church.slug}`))?.status()).toBe(404);
        await memberPage.goto("/");
        await expect(memberPage.getByRole("heading", { name: "You’re not in a Church yet", level: 1 })).toBeVisible();

        await row.getByRole("button", { name: `Actions for ${church.name}` }).click();
        await page.getByRole("menuitem", { name: "Reactivate" }).click();
        await expect(page.getByText(`${church.name} reactivated`)).toBeVisible();
        await expect(row).toContainText("Active");
        await memberPage.goto("/");
        await expect(memberPage).toHaveURL(`/${church.slug}`);
        await member.context.close();
    });

    test("the Church list and its actions send no data protection contact", async ({ page, request, browser, baseURL }) => {
        const member = await newUserContext(browser, baseURL!);
        const church = await createChurchRunBy(request, member);
        const email = `desk-${church.slug}@example.com`;
        const planted = await member.context.request.patch(`/api/v1/churches/${church.id}`, {
            data: { dataProtectionContact: { name: "Privacy desk", email } },
        });
        expect(planted.status()).toBe(200);

        const list = `/churches?search=${church.slug}`;
        const html = await (await request.get(list)).text();
        expect(html).toContain(church.name);
        expect(html).not.toContain(email);

        await page.goto(list);
        await page.getByRole("button", { name: `Actions for ${church.name}` }).click();
        await page.getByRole("menuitem", { name: "Deactivate" }).click();
        const answered = page.waitForResponse((response) => response.request().method() === "POST" && response.url().includes("/churches"));
        await page.getByRole("alertdialog").getByRole("button", { name: "Deactivate" }).click();
        const answer = await (await answered).text();
        expect(answer).toContain(church.name);
        expect(answer).not.toContain(email);
        await member.context.close();
        await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
    });

    test("deleting asks for the Church's name, then erases it", async ({ page, request, browser, baseURL }) => {
        const member = await newUserContext(browser, baseURL!);
        const church = await createChurchRunBy(request, member);

        await page.goto(`/churches?search=${church.slug}`);
        await page.getByRole("button", { name: `Actions for ${church.name}` }).click();
        await page.getByRole("menuitem", { name: "Delete" }).click();
        const dialog = page.getByRole("dialog");
        await expect(dialog).toContainText("Everyone's data in it is erased");
        const confirm = dialog.getByRole("button", { name: "Delete for good" });
        await expect(confirm).toBeDisabled();
        await dialog.getByLabel("Church name").fill(church.name.toUpperCase());
        await expect(confirm).toBeDisabled();
        await dialog.getByLabel("Church name").fill(church.name);
        await confirm.click();
        await expect(page.getByText(`${church.name} deleted`)).toBeVisible();
        await expect(page.getByRole("row", { name: new RegExp(church.name) })).toHaveCount(0);

        expect((await (await member.context.newPage()).goto(`/${church.slug}`))?.status()).toBe(404);
        await member.context.close();
    });
});

test.describe("Church lifecycle API", () => {
    test("only the Instance administrator deactivates, reactivates and deletes", async ({ request, browser, baseURL }) => {
        const admin = await newUserContext(browser, baseURL!);
        const church = await createChurchRunBy(request, admin);
        const own = admin.context.request;

        expect((await own.patch(`/api/v1/churches/${church.id}`, { data: { active: false } })).status()).toBe(403);
        expect((await own.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } })).status()).toBe(403);

        const deactivated = await request.patch(`/api/v1/churches/${church.id}`, { data: { active: false } });
        expect(deactivated.status()).toBe(200);
        expect(await deactivated.json()).toMatchObject({ active: false });
        expect((await own.get(`/api/v1/churches/${church.id}`)).status()).toBe(404);
        expect(await (await own.get("/api/v1/me/church-contexts")).json()).toMatchObject({ data: [], pagination: { total: 0 } });
        expect(await (await request.get(`/api/v1/churches?search=${church.slug}`)).json()).toMatchObject({
            data: [{ id: church.id, active: false }],
        });

        expect((await request.patch(`/api/v1/churches/${church.id}`, { data: { active: true } })).status()).toBe(200);
        expect((await own.get(`/api/v1/churches/${church.id}`)).status()).toBe(200);

        const mismatch = await request.delete(`/api/v1/churches/${church.id}`, { data: { name: "Not its name" } });
        expect(mismatch.status()).toBe(400);
        expect((await mismatch.json()).error.code).toBe("CHURCH_NAME_MISMATCH");
        expect((await request.delete(`/api/v1/churches/${church.id}`, { data: {} })).status()).toBe(400);

        expect((await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } })).status()).toBe(204);
        expect((await request.get(`/api/v1/churches/${church.id}`)).status()).toBe(404);
        const audit = await (await request.get(`/api/v1/audit-logs?action=church.delete&entityId=${church.id}`)).json();
        expect(audit).toMatchObject({ data: [{ metadata: { name: church.name } }], pagination: { total: 1 } });
        await admin.context.close();
    });

    test("requires credentials", async ({ request, playwright, baseURL }) => {
        const church = await (await request.post("/api/v1/churches", { data: kenyaChurch(unique()) })).json();
        const anonymous = await playwright.request.newContext({ baseURL, ...signedOut });
        expect((await anonymous.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } })).status()).toBe(401);
        await anonymous.dispose();
    });
});
