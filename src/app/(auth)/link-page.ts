import type { Metadata } from "next";
import { ApiError } from "@/lib/api/errors";

/**
 * The metadata of a page opened by a token in its address: no search engine indexes it and no request it makes, or link
 * followed from it, says where it came from. The architecture test asks for it on every such page.
 */
export function linkMetadata(title: string): Metadata {
    return { title, robots: { index: false, follow: false }, referrer: "no-referrer" };
}

/** What a link opens, or why it opens nothing. */
export type LinkRead<T> = { data: T; refused?: never } | { data?: never; refused: "invalid" | "expired" };

/**
 * Reads what a token opens. The service's refusal of the link (404, or 409 once it expired) becomes a reason for
 * `LinkUnavailable`; anything else is still an error.
 */
export async function readLink<T>(read: () => Promise<T>): Promise<LinkRead<T>> {
    try {
        return { data: await read() };
    } catch (error) {
        if (!(error instanceof ApiError) || ![404, 409].includes(error.status)) throw error;
        return { refused: error.code.endsWith("_EXPIRED") ? "expired" : "invalid" };
    }
}
