import { NextResponse } from "next/server";
import { getChurchImport } from "@/features/church-transfer/church-import";
import { apiHandler } from "@/lib/api/handler";

export const GET = apiHandler<{ importId: string }>(
    { route: "/api/v1/church-imports/[importId]", sessionOnly: true },
    async (_request, { actor, params }) => NextResponse.json(await getChurchImport(actor, params.importId)),
);
