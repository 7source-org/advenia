import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { BlockedAddressError, fetchBounded, isPublicAddress, postWebhook } from "./http";

describe("isPublicAddress (SSRF protection)", () => {
    it.each(["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"])("allows public address %s", (address) => {
        expect(isPublicAddress(address)).toBe(true);
    });

    it.each([
        "127.0.0.1",
        "10.1.2.3",
        "172.20.0.1",
        "192.168.0.10",
        "169.254.169.254", // cloud metadata
        "100.64.0.1",
        "0.0.0.0",
        "::1",
        "fd00::1",
        "fe80::1",
        "::ffff:127.0.0.1", // IPv4-mapped IPv6
        "not-an-ip",
    ])("blocks %s", (address) => {
        expect(isPublicAddress(address)).toBe(false);
    });

    it("refuses IP literals pointing to the internal network without connecting", async () => {
        const post = postWebhook(new URL("http://169.254.169.254/latest/meta-data"), "{}", {
            headers: {},
            timeoutMs: 1000,
            allowPrivate: false,
        });
        await expect(post).rejects.toBeInstanceOf(BlockedAddressError);
    });

    it("refuses host names that resolve to the internal network", async () => {
        const post = postWebhook(new URL("http://localhost:1/"), "{}", { headers: {}, timeoutMs: 1000, allowPrivate: false });
        await expect(post).rejects.toBeInstanceOf(BlockedAddressError);
    });
});

describe("fetchBounded (redirects, size and time)", () => {
    /** A local server whose routes answer by path; only its own origin is trusted as a private address. */
    async function site(routes: Record<string, (response: ServerResponse) => void>) {
        const server = createServer((request, response) => {
            const route = routes[request.url ?? ""];
            if (!route) return response.writeHead(404).end();
            route(response);
        });
        await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
        const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        const options = { timeoutMs: 2000, maxBytes: 1024, allowPrivate: (url: URL) => url.origin === origin };
        return { origin, options, close: () => new Promise((resolve) => server.close(resolve)) };
    }
    const redirect = (location: string) => (response: ServerResponse) => response.writeHead(302, { location }).end();
    const text = (body: string) => (response: ServerResponse) => response.writeHead(200, { "content-type": "text/plain" }).end(body);

    it("follows up to three redirects and answers with the final URL and body", async () => {
        const { origin, options, close } = await site({
            "/a": redirect("/b"),
            "/b": redirect("/c"),
            "/c": redirect("/d"),
            "/d": text("guide"),
        });
        try {
            const answer = await fetchBounded(new URL(`${origin}/a`), options);
            expect(answer).toMatchObject({ status: 200, body: "guide", url: `${origin}/d`, contentType: "text/plain" });
        } finally {
            await close();
        }
    });

    it("refuses a fourth redirect", async () => {
        const { origin, options, close } = await site({
            "/a": redirect("/b"),
            "/b": redirect("/c"),
            "/c": redirect("/d"),
            "/d": redirect("/e"),
            "/e": text("too far"),
        });
        try {
            await expect(fetchBounded(new URL(`${origin}/a`), options)).rejects.toMatchObject({ reason: "redirects" });
        } finally {
            await close();
        }
    });

    it("checks every redirect hop: a hop to loopback or to another scheme is refused", async () => {
        const { origin, options, close } = await site({
            "/loopback": redirect("http://127.0.0.1/"),
            "/name": redirect("http://localhost:9/"),
            "/file": redirect("file:///etc/passwd"),
        });
        try {
            await expect(fetchBounded(new URL(`${origin}/loopback`), options)).rejects.toBeInstanceOf(BlockedAddressError);
            await expect(fetchBounded(new URL(`${origin}/name`), options)).rejects.toBeInstanceOf(BlockedAddressError);
            await expect(fetchBounded(new URL(`${origin}/file`), options)).rejects.toMatchObject({ reason: "protocol" });
        } finally {
            await close();
        }
    });

    it("refuses a body over the size limit, declared or streamed", async () => {
        const big = "x".repeat(2048);
        const { origin, options, close } = await site({
            "/declared": text(big),
            "/streamed": (response) => {
                response.writeHead(200, { "content-type": "text/plain", "transfer-encoding": "chunked" });
                for (let i = 0; i < 4; i++) response.write("x".repeat(512));
                response.end();
            },
        });
        try {
            await expect(fetchBounded(new URL(`${origin}/declared`), options)).rejects.toMatchObject({ reason: "size" });
            await expect(fetchBounded(new URL(`${origin}/streamed`), options)).rejects.toMatchObject({ reason: "size" });
        } finally {
            await close();
        }
    });

    it("gives up after the time limit, redirects included", async () => {
        const { origin, options, close } = await site({ "/a": redirect("/slow"), "/slow": () => {} });
        try {
            await expect(fetchBounded(new URL(`${origin}/a`), { ...options, timeoutMs: 200 })).rejects.toMatchObject({ reason: "timeout" });
        } finally {
            await close();
        }
    });

    it("refuses a private address unless the caller trusts that URL", async () => {
        const { origin, close } = await site({ "/a": text("ok") });
        try {
            await expect(fetchBounded(new URL(`${origin}/a`), { timeoutMs: 1000, maxBytes: 10 })).rejects.toBeInstanceOf(
                BlockedAddressError,
            );
        } finally {
            await close();
        }
    });
});
