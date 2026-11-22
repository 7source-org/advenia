import { describe, expect, it } from "vitest";
import { BlockedAddressError, isPublicAddress, postWebhook } from "./http";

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
