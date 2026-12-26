import { expect, test } from "@playwright/test";
import { newUserContext } from "../setup/users";

// Smallest valid PNG (1x1, transparent)
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

test("upload and remove the profile picture in settings", async ({ browser, baseURL }) => {
    const { context } = await newUserContext(browser, baseURL!);
    const page = await context.newPage();

    await page.goto("/settings");
    await page.getByLabel("Choose photo").setInputFiles({ name: "me.png", mimeType: "image/png", buffer: PNG });
    await expect(page.getByRole("group", { name: "Photo framing" })).toBeVisible();
    await page.getByRole("button", { name: "Use this photo" }).click();
    await expect(page.getByText("Picture updated")).toBeVisible();

    // The app shell (user menu) shows the new picture, served by the authenticated API
    const image = page.getByRole("button", { name: "User menu" }).locator('[data-slot="avatar-image"]');
    // The <img> only appears once the image has loaded — the first request compiles the route in `next dev`
    await expect(image).toHaveAttribute("src", /\/api\/v1\/users\/.+\/avatar\?v=\d+/, { timeout: 60_000 });
    const served = await context.request.get((await image.getAttribute("src"))!);
    expect(served.headers()["content-type"]).toMatch(/^image\/(webp|png)$/);
    expect((await served.body()).byteLength).toBeGreaterThan(0);

    await page.getByRole("button", { name: "Remove photo" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Remove your photo?" });
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: "Remove picture" }).click();
    await expect(page.getByText("Picture removed")).toBeVisible();
    await expect(page.getByRole("button", { name: "Remove photo" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "User menu" }).locator('[data-slot="avatar-image"]')).toHaveCount(0);
    await context.close();
});

test("the file type is checked by its content, not by its name", async ({ browser, baseURL }) => {
    const { context } = await newUserContext(browser, baseURL!);
    const page = await context.newPage();

    await page.goto("/settings");
    await page.getByLabel("Choose photo").setInputFiles({
        name: "fake.png",
        mimeType: "image/png",
        buffer: Buffer.from("<svg onload=alert(1)>"),
    });
    await expect(page.getByText("Unsupported file type — use PNG, JPEG or WebP")).toBeVisible();

    const api = await context.request.post("/api/v1/me/avatar", {
        multipart: { file: { name: "fake.png", mimeType: "image/png", buffer: Buffer.from("not an image") } },
    });
    expect(api.status()).toBe(400);
    expect((await api.json()).error.code).toBe("UNSUPPORTED_FILE_TYPE");
    await context.close();
});

test.describe("avatar API", () => {
    test("upload, read (self and admin), forbidden for other users, delete", async ({ request, browser, baseURL }) => {
        const { context: owner } = await newUserContext(browser, baseURL!);
        const { context: stranger } = await newUserContext(browser, baseURL!);
        const { id } = await (await owner.request.get("/api/v1/me")).json();

        const missing = await owner.request.post("/api/v1/me/avatar", { data: { file: "nope" } });
        expect((await missing.json()).error.code).toBe("FILE_REQUIRED");

        const upload = await owner.request.post("/api/v1/me/avatar", {
            multipart: { file: { name: "a.png", mimeType: "image/png", buffer: PNG } },
        });
        expect(upload.status()).toBe(200);
        const { image } = await upload.json();
        expect(image).toMatch(new RegExp(`^/api/v1/users/${id}/avatar\\?v=\\d+$`));
        expect(await (await owner.request.get("/api/v1/me")).json()).toMatchObject({ image });

        const asOwner = await owner.request.get(image);
        expect(asOwner.status()).toBe(200);
        expect(asOwner.headers()["cache-control"]).toContain("private");
        expect((await request.get(image)).status()).toBe(200); // admin (users:read)
        expect((await stranger.request.get(image)).status()).toBe(403);

        expect((await owner.request.delete("/api/v1/me/avatar")).status()).toBe(204);
        const gone = await owner.request.get(image);
        expect(gone.status()).toBe(404);
        expect((await gone.json()).error.code).toBe("AVATAR_NOT_FOUND");

        await Promise.all([owner.close(), stranger.close()]);
    });
});
