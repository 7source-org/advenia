import { notFound } from "next/navigation";
import { cache } from "react";
import { getChurchBySlug } from "@/features/churches/service";
import { ApiError } from "@/lib/api/errors";
import { requireActor } from "@/lib/auth";

/** The Church of the URL, once per request (metadata and page share it); a Church out of reach is a 404 page. */
export const currentChurch = cache(async (slug: string) => {
    try {
        return await getChurchBySlug(await requireActor(), slug);
    } catch (error) {
        if (error instanceof ApiError && error.status === 404) notFound();
        throw error;
    }
});
