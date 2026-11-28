import { getAvatar } from "@/features/avatars/service";
import { imageResponse } from "@/lib/api/download";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string };

// The URL carries a version (?v=) that changes on every upload
export const GET = apiHandler<Params>({ route: "/api/v1/users/[id]/avatar" }, async (_request, { actor, params }) =>
    imageResponse(await getAvatar(actor, params.id)),
);
