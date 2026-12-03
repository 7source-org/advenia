import { NextResponse } from "next/server";
import { responseLinkAnswerSchema } from "@/features/response-links/schemas";
import { declineResponseLink } from "@/features/response-links/service";
import { optionalJson } from "@/lib/api/body";
import { apiHandler, publicCaller } from "@/lib/api/handler";
export const POST = apiHandler<{ token: string }, false>(
    { route: "/api/v1/response-links/[token]/decline", auth: false },
    async (request, { actor, params }) => {
        const input = responseLinkAnswerSchema.parse(await optionalJson(request));
        const result = await declineResponseLink(publicCaller(request, actor), params.token, input);
        return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
    },
);
