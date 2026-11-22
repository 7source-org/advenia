import { getAvatar } from "@/features/avatars/service";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string };

export const GET = apiHandler<Params>({ route: "/api/v1/users/[id]/avatar" }, async (_request, { actor, params }) => {
    const avatar = await getAvatar(actor, params.id);
    return new Response(avatar.body, {
        headers: {
            "Content-Type": avatar.contentType,
            ...(avatar.size !== undefined && { "Content-Length": String(avatar.size) }),
            // The URL carries a version (?v=) that changes on every upload: safe to cache, but only in the browser
            "Cache-Control": "private, max-age=31536000, immutable",
            // Even if a file slipped through validation, it can never run as a document
            "Content-Security-Policy": "default-src 'none'; sandbox",
        },
    });
});
