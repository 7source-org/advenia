import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { reportMinistries } from "@/features/reports/service";
import { apiHandler } from "@/lib/api/handler";

export const GET = apiHandler<{ id: string }>(
    { route: "/api/v1/churches/[id]/reports/ministries" },
    async (_request, { actor, params }) => {
        const context = await resolveChurchContext(actor, { id: params.id });
        return NextResponse.json({ data: await reportMinistries(context) });
    },
);
