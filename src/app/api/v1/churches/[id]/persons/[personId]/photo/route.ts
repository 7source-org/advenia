import { resolveChurchContext } from "@/features/churches/service";
import { getPersonPhoto } from "@/features/persons/service";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; personId: string };

export const GET = apiHandler<Params>({ route: "/api/v1/churches/[id]/persons/[personId]/photo" }, async (_request, { actor, params }) => {
    const photo = await getPersonPhoto(await resolveChurchContext(actor, { id: params.id }), params.personId);
    return new Response(photo.body, {
        headers: {
            "Content-Type": photo.contentType,
            ...(photo.size !== undefined && { "Content-Length": String(photo.size) }),
            // The URL carries a version (?v=) that changes with the photo: safe to cache, but only in the browser
            "Cache-Control": "private, max-age=31536000, immutable",
            // Even if a file slipped through validation, it can never run as a document
            "Content-Security-Policy": "default-src 'none'; sandbox",
        },
    });
});
