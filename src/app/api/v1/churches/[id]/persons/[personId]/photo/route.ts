import { resolveChurchContext } from "@/features/churches/service";
import { getPersonPhoto } from "@/features/persons/service";
import { imageResponse } from "@/lib/api/download";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; personId: string };

// The URL carries a version (?v=) that changes with the photo
export const GET = apiHandler<Params>({ route: "/api/v1/churches/[id]/persons/[personId]/photo" }, async (_request, { actor, params }) =>
    imageResponse(await getPersonPhoto(await resolveChurchContext(actor, { id: params.id }), params.personId)),
);
