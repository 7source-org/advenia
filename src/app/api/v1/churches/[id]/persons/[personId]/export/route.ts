import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { exportPersonData } from "@/features/privacy/service";
import { apiHandler } from "@/lib/api/handler";

export const GET = apiHandler<{ id: string; personId: string }>(
    { route: "/api/v1/churches/[id]/persons/[personId]/export" },
    async (_request, { actor, params }) => {
        const data = await exportPersonData(await resolveChurchContext(actor, { id: params.id }), params.personId);
        return NextResponse.json(data, {
            headers: { "Content-Disposition": 'attachment; filename="person-data.json"', "Cache-Control": "no-store" },
        });
    },
);
