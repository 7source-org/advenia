// @vitest-environment node
import { type Server, createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as wait } from "node:timers/promises";
import { afterEach, expect, it } from "vitest";
import { allowSlowUploads } from "./request-timeout";

let server: Server;

afterEach(() => void server.close());

/** The status a server that cuts requests off after 100 ms gives one whose body takes half a second to arrive. */
async function slowUpload() {
    server = createServer({ requestTimeout: 100, headersTimeout: 100, connectionsCheckingInterval: 20 }, (incoming, response) => {
        incoming.resume().on("end", () => response.end());
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const upload = request({ port, host: "127.0.0.1", method: "POST" });
    const status = new Promise((resolve) => {
        upload.on("response", (response) => resolve(response.resume().statusCode));
        upload.on("error", () => resolve("cut off"));
    });
    upload.write("first half");
    await wait(500);
    upload.end("second half");
    return status;
}

it("lets the body of a request take longer to arrive than Node does on its own", async () => {
    expect(await slowUpload()).not.toBe(200);
    server.close();
    allowSlowUploads();
    expect(await slowUpload()).toBe(200);
});
