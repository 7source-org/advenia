import { lookup } from "node:dns";
import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";

// HTTP client for webhooks with SSRF protection (OWASP API7): a webhook URL is chosen by a user, so it must not
// reach the internal network (database, cloud metadata at 169.254.169.254, localhost admin ports...).
// The address is checked when the socket connects — after DNS resolution — so DNS rebinding can't bypass it.

const privateRanges = new BlockList();
for (const [network, prefix] of [
    ["0.0.0.0", 8],
    ["10.0.0.0", 8],
    ["100.64.0.0", 10],
    ["127.0.0.0", 8],
    ["169.254.0.0", 16],
    ["172.16.0.0", 12],
    ["192.0.0.0", 24],
    ["192.168.0.0", 16],
    ["198.18.0.0", 15],
    ["224.0.0.0", 4],
    ["240.0.0.0", 4],
] as const) {
    privateRanges.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
    ["::", 128],
    ["::1", 128],
    ["fc00::", 7],
    ["fe80::", 10],
    ["ff00::", 8],
] as const) {
    privateRanges.addSubnet(network, prefix, "ipv6");
}

/** false for loopback, private, link-local, multicast and reserved addresses (IPv4, IPv6 and IPv4-mapped IPv6). */
export function isPublicAddress(address: string): boolean {
    const mapped = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)?.[1];
    if (mapped) return isPublicAddress(mapped);
    const family = isIP(address);
    if (!family) return false;
    return !privateRanges.check(address, family === 4 ? "ipv4" : "ipv6");
}

export class BlockedAddressError extends Error {
    constructor(address: string) {
        super(`Webhook URL resolves to a private address (${address})`);
    }
}

export type WebhookResponse = { status: number; body: string; retryAfter?: string };

type RequestOptions = { headers: Record<string, string>; timeoutMs: number; allowPrivate: boolean };

type OutboundRequestOptions = RequestOptions & {
    method: "GET" | "POST";
    body?: string;
    binary?: Buffer;
    responseLimit: number;
};

/** POSTs a JSON body. Doesn't follow redirects (a redirect could point to an internal address). */
export function postWebhook(url: URL, body: string, options: RequestOptions): Promise<WebhookResponse> {
    return requestOutbound(url, { ...options, method: "POST", body, responseLimit: 1024 });
}

/** Makes a bounded HTTP request with DNS checked on the socket's actual lookup. */
export async function requestOutbound(url: URL, { responseLimit, ...options }: OutboundRequestOptions): Promise<WebhookResponse> {
    const response = await openOutbound(url, options);
    let received = "";
    response.body.setEncoding("utf8");
    for await (const chunk of response.body as AsyncIterable<string>) {
        if (received.length < responseLimit) received += chunk.slice(0, responseLimit - received.length);
    }
    return { status: response.status, body: received, retryAfter: response.retryAfter };
}

export type OpenResponse = { status: number; retryAfter?: string; contentType?: string; body: IncomingMessage };

/**
 * Starts an HTTP request with DNS checked on the socket's actual lookup and answers as soon as the response headers
 * arrive: the caller reads (and bounds) the body as it streams. `signal` ends the request early, on top of the timeout.
 */
export function openOutbound(
    url: URL,
    {
        method,
        body: text,
        binary,
        headers,
        timeoutMs,
        allowPrivate,
        signal,
    }: Omit<OutboundRequestOptions, "responseLimit"> & {
        signal?: AbortSignal;
    },
): Promise<OpenResponse> {
    const body = binary ?? text;
    const client = url.protocol === "https:" ? https : http;
    // IP literals (http://10.0.0.1/) skip DNS — and so the lookup below — check them here
    const literal = url.hostname.replace(/^\[|\]$/g, "");
    if (isIP(literal) && !allowPrivate && !isPublicAddress(literal)) {
        return Promise.reject(new BlockedAddressError(literal));
    }
    const timeout = AbortSignal.timeout(timeoutMs);

    return new Promise((resolve, reject) => {
        const request = client.request(
            url,
            {
                method,
                headers:
                    body === undefined
                        ? headers
                        : {
                              ...headers,
                              "content-type": headers["content-type"] ?? "application/json",
                              "content-length": Buffer.byteLength(body),
                          },
                signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
                lookup: (hostname, options, callback) =>
                    lookup(hostname, { ...options, all: true }, (error, addresses) => {
                        if (error) return callback(error, "", 0);
                        const blocked = addresses.find(({ address }) => !allowPrivate && !isPublicAddress(address));
                        if (blocked) return callback(new BlockedAddressError(blocked.address), "", 0);
                        // `all: true` was forced above: answer in the shape the caller asked for
                        if (options.all) return (callback as (e: null, a: typeof addresses) => void)(null, addresses);
                        callback(null, addresses[0].address, addresses[0].family);
                    }),
            },
            (response) =>
                resolve({
                    status: response.statusCode ?? 0,
                    retryAfter: response.headers["retry-after"],
                    contentType: response.headers["content-type"],
                    body: response,
                }),
        );
        request.on("error", reject);
        request.end(body);
    });
}

export type FetchLimit = "redirects" | "protocol" | "size" | "timeout";

/** A bounded fetch stopped by one of its limits (the caller keeps what it had). */
export class FetchLimitError extends Error {
    constructor(readonly reason: FetchLimit) {
        super(`Fetch refused: ${reason}`);
    }
}

export type BoundedOptions = {
    /** For the whole fetch, redirects included */
    timeoutMs: number;
    maxBytes: number;
    maxRedirects?: number;
    headers?: Record<string, string>;
    /** The URLs (an operator's own server) allowed to resolve to a private address: none by default */
    allowPrivate?: (url: URL) => boolean;
};

export type BoundedResponse = { url: string; status: number; contentType?: string; body: string };

const redirects = new Set([301, 302, 303, 307, 308]);

/**
 * GETs a URL someone configured, following at most `maxRedirects` redirects (3 by default). Every hop is a new request
 * through the SSRF-checked transport: its scheme must be http(s) and its address public after DNS resolution, unless
 * `allowPrivate` trusts that very URL. The body is cut off past `maxBytes`, whatever the declared length, and the time
 * limit covers every hop.
 */
export async function fetchBounded(
    url: URL,
    { timeoutMs, maxBytes, maxRedirects = 3, headers = {}, allowPrivate = () => false }: BoundedOptions,
): Promise<BoundedResponse> {
    const deadline = AbortSignal.timeout(timeoutMs);
    let current = url;
    try {
        for (let hop = 0; ; hop++) {
            if (current.protocol !== "http:" && current.protocol !== "https:") throw new FetchLimitError("protocol");
            const response = await openOutbound(current, {
                method: "GET",
                headers,
                timeoutMs,
                allowPrivate: allowPrivate(current),
                signal: deadline,
            });
            const location = response.body.headers.location;
            if (redirects.has(response.status) && location) {
                response.body.resume();
                if (hop >= maxRedirects) throw new FetchLimitError("redirects");
                current = new URL(location, current);
                continue;
            }
            if (Number(response.body.headers["content-length"] ?? 0) > maxBytes) {
                response.body.destroy();
                throw new FetchLimitError("size");
            }
            const chunks: Buffer[] = [];
            let size = 0;
            for await (const chunk of response.body as AsyncIterable<Buffer>) {
                size += chunk.length;
                if (size > maxBytes) {
                    response.body.destroy();
                    throw new FetchLimitError("size");
                }
                chunks.push(chunk);
            }
            return {
                url: current.toString(),
                status: response.status,
                contentType: response.contentType,
                body: Buffer.concat(chunks).toString("utf8"),
            };
        }
    } catch (error) {
        if (deadline.aborted && !(error instanceof FetchLimitError) && !(error instanceof BlockedAddressError))
            throw new FetchLimitError("timeout");
        throw error;
    }
}
