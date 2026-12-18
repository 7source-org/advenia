import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { listProviderGroups } from "@/features/assistant/service";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string };

export const GET = apiHandler<Params>(
    { route: "/api/v1/churches/[id]/assistant/provider-groups", sessionOnly: true },
    async (_request, { actor, params }) => {
        const groups = await listProviderGroups(await resolveChurchContext(actor, { id: params.id }));
        return NextResponse.json({ data: groups }, { headers: { "Cache-Control": "no-store" } });
    },
);
