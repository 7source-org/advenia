import { beforeEach, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { regularLogin } from "@test/db/factories";
import { storedFiles } from "@test/helpers/memory-storage";
import { createUpload } from "./service";

vi.mock("@/lib/storage", async () => await import("@test/helpers/memory-storage"));

beforeEach(() => storedFiles.clear());

const file = { fileName: "central.advenia", contentType: "application/octet-stream", declaredSize: 10 };
const bytes = new TextEncoder().encode("half");

/** The first half of a file whose sender then goes away: the connection ends as `end` says. */
function cutShort(end: (body: ReadableStreamDefaultController<Uint8Array>) => void) {
    const sender = new AbortController();
    const body = new ReadableStream<Uint8Array>({
        start: (controller) => controller.enqueue(bytes),
        pull(controller) {
            sender.abort();
            end(controller);
        },
    });
    return { body, signal: sender.signal };
}

it.each([
    ["the connection breaks", (body: ReadableStreamDefaultController) => body.error(new Error("aborted"))],
    ["what arrived ends as if it were whole", (body: ReadableStreamDefaultController) => body.close()],
])("keeps nothing of an upload that was cancelled: %s", async (_, end) => {
    const { actor } = await regularLogin();
    await expect(createUpload(actor, { ...file, ...cutShort(end) })).rejects.toMatchObject({ status: 400, code: "UPLOAD_CANCELLED" });
    expect(await db.upload.count()).toBe(0);
    expect(storedFiles.size).toBe(0);
});

it("still tells a failure of the storage from a cancelled upload", async () => {
    const { actor } = await regularLogin();
    const body = new ReadableStream<Uint8Array>({ pull: (controller) => controller.error(new Error("storage went away")) });
    await expect(createUpload(actor, { ...file, body, signal: new AbortController().signal })).rejects.toThrow("storage went away");
});
