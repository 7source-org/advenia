import { notFound } from "next/navigation";
import { cache } from "react";
import { resolveMinistryContext } from "@/features/ministries/service";
import { ApiError } from "@/lib/api/errors";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../../current-church";

/**
 * The Ministry of the URL for the viewer, once per request (the title and the page share it); one out of reach (another
 * Church's, deleted, unknown) is the 404 page.
 */
export const currentMinistry = cache(async (church: string, ministryId: string) => {
    const context = await currentChurch(church);
    if (!can(context, "church:ministries")) notFound();
    try {
        return await resolveMinistryContext(context, ministryId);
    } catch (error) {
        if (error instanceof ApiError && error.status === 404) notFound();
        throw error;
    }
});
