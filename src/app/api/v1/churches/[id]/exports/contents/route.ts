import { NextResponse } from "next/server";
import { getChurchExportContents } from "@/features/church-transfer/service";
import { resolveChurchContext } from "@/features/churches/service";
import { apiHandler } from "@/lib/api/handler";

export const GET = apiHandler<{ id: string }>(
    { route: "/api/v1/churches/[id]/exports/contents", sessionOnly: true },
    async (_request, { actor, params }) => {
        const context = await resolveChurchContext(actor, { id: params.id });
        return NextResponse.json(await getChurchExportContents(context));
    },
);
