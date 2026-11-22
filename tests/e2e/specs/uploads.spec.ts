import { expect, test } from "@playwright/test";
import { newUserContext } from "../setup/users";

// The bucket is private: files go in and out only through the application.
// tests/e2e/server.env sets STORAGE_MAX_FILE_SIZE_MB=12.
const MB = 1024 * 1024;

test("the browser uploads through the app and downloads the file as an attachment", async ({ browser, baseURL }) => {
    const { context } = await newUserContext(browser, baseURL!);
    const page = await context.newPage();
    await page.goto("/settings");

    // Same request <FileUpload> makes, from the page (session cookie, same origin)
    const content = "<html><script>alert(1)</script></html>";
    const created = await page.evaluate(async (body) => {
        const response = await fetch(`/api/v1/uploads?fileName=${encodeURIComponent("página.html")}`, {
            method: "POST",
            headers: { "Content-Type": "text/html" },
            body,
        });
        return { status: response.status, upload: await response.json() };
    }, content);
    expect(created.status).toBe(201);
    expect(created.upload).toMatchObject({ fileName: "página.html", contentType: "text/html", size: content.length, claimedAt: null });

    // Streamed back by the app; HTML never renders on our domain
    const download = await context.request.get(`/api/v1/uploads/${created.upload.id}/download`);
    expect(download.headers()["content-disposition"]).toBe("attachment; filename*=UTF-8''p%C3%A1gina.html");
    expect(download.headers()["x-content-type-options"]).toBe("nosniff");
    expect(await download.text()).toBe(content);

    await context.close();
});

test.describe("uploads API", () => {
    test("files over 10 MB stream to storage (the proxy would cut them)", async ({ request }) => {
        const file = Buffer.alloc(11 * MB, 7);
        const created = await request.post("/api/v1/uploads?fileName=big.bin", {
            headers: { "Content-Type": "application/octet-stream" },
            data: file,
        });
        expect(created.status()).toBe(201);
        const upload = await created.json();
        expect(upload.size).toBe(file.length);

        const download = await request.get(`/api/v1/uploads/${upload.id}/download`);
        expect(Buffer.from(await download.body()).equals(file)).toBe(true);
        expect((await request.delete(`/api/v1/uploads/${upload.id}`)).status()).toBe(204);
    });

    test("the size limit holds even when the client doesn't declare the size", async ({ request, context, baseURL }) => {
        // Declared too large: refused before reading
        const declared = await request.post("/api/v1/uploads?fileName=huge.bin", { data: Buffer.alloc(13 * MB) });
        expect(declared.status()).toBe(413);
        expect((await declared.json()).error.code).toBe("FILE_TOO_LARGE");

        // Chunked, no Content-Length: the app counts the bytes and aborts past the limit
        const cookie = (await context.cookies()).map(({ name, value }) => `${name}=${value}`).join("; ");
        const chunk = new Uint8Array(MB);
        let sent = 0;
        const body = new ReadableStream<Uint8Array>({
            pull(controller) {
                if (sent++ < 13) controller.enqueue(chunk);
                else controller.close();
            },
        });
        const streamed = await fetch(`${baseURL}/api/v1/uploads?fileName=stream.bin`, {
            method: "POST",
            headers: { cookie, "Content-Type": "application/octet-stream" },
            body,
            duplex: "half",
        } as RequestInit);
        expect(streamed.status).toBe(413);
    });

    test("empty bodies, bad names and other users' uploads are refused", async ({ request, browser, baseURL }) => {
        expect((await (await request.post("/api/v1/uploads?fileName=empty.txt", { data: "" })).json()).error.code).toBe("FILE_REQUIRED");
        expect((await request.post("/api/v1/uploads?fileName=..%2Fescape.txt", { data: "x" })).status()).toBe(400);

        const upload = await (await request.post("/api/v1/uploads?fileName=mine.txt", { data: "mine" })).json();
        const { context } = await newUserContext(browser, baseURL!);
        expect((await context.request.get(`/api/v1/uploads/${upload.id}`)).status()).toBe(404);
        expect((await context.request.get(`/api/v1/uploads/${upload.id}/download`)).status()).toBe(404);
        await context.close();
    });
});
