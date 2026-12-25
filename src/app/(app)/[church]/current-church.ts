import { notFound } from "next/navigation";
import { after } from "next/server";
import { cache } from "react";
import { openChurch, resolveChurchContext } from "@/features/churches/service";
import { ApiError } from "@/lib/api/errors";
import { requireActor } from "@/lib/auth";
import { getLogger } from "@/lib/logger";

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
    if (context.link) {
        // Opening a Church makes it the one the person lands on next time. No page waits for it, but it starts now, as a
        // promise and not a callback, which would run only after the answer: `/` may be the very next request.
        const log = await getLogger();
        after(
            openChurch(context).catch((err: unknown) => log.error({ err, churchId: context.church.id }, "last used Church not recorded")),
        );
    } else {
        // The audited visit of an Instance administrator: without its record the page does not open
        await openChurch(context);
    }
    return context;
});
