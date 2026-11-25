import { notFound } from "next/navigation";
import { cache } from "react";
import { openChurch, resolveChurchContext } from "@/features/churches/service";
import { ApiError } from "@/lib/api/errors";
import { requireActor } from "@/lib/auth";

/**
 * The Church context of the URL (`/<slug>/...`), once per request (layout, metadata and page share it). A Church out of
 * reach is the 404 page: Church-scoped pages start here, never with the database or the slug alone.
 */
export const currentChurch = cache(async (slug: string) => {
    let context;
    try {
        context = await resolveChurchContext(await requireActor(), { slug });
    } catch (error) {
        if (error instanceof ApiError && error.status === 404) notFound();
        throw error;
    }
    // Opening a Church makes it the one the person lands on next time (an Instance administrator's visit is audited)
    await openChurch(context);
    return context;
});
