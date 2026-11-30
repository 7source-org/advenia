import { NextResponse } from "next/server";
import { getManagedData } from "@/features/privacy/service";
import { apiHandler, publicCaller } from "@/lib/api/handler";
export const GET = apiHandler<{ token: string }, false>(
    { route: "/api/v1/consent-management/[token]/data", auth: false },
    async (request, { actor, params }) => {
        return NextResponse.json(await getManagedData(publicCaller(request, actor), params.token), {
            headers: { "Cache-Control": "no-store", "Content-Disposition": 'attachment; filename="church-data.json"' },
        });
    },
);
