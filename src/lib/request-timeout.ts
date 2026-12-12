import type { Server } from "node:http";
import { subscribe } from "node:diagnostics_channel";

// Node cuts off a request whose body takes more than 5 minutes to arrive (`server.requestTimeout`), which a Church
// export on an ordinary connection does. `next start` neither changes that nor offers an option for it, and hands its
// server to no one, so the server is reached through the channel Node announces every request on. Slow headers are still
// cut off after a minute (`server.headersTimeout`), so connections that send nothing can't pile up.

/** Longest a request may take to arrive: 1 GB at about 2.4 Mbit/s. */
export const REQUEST_TIMEOUT_MS = 60 * 60 * 1000;

/** Gives every request to this process's HTTP servers that long to arrive, the one that tells of the server included. */
export function allowSlowUploads(timeout = REQUEST_TIMEOUT_MS) {
    subscribe("http.server.request.start", (message) => {
        (message as { server: Server }).server.requestTimeout = timeout;
    });
}
