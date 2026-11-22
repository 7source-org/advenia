import { NextResponse } from "next/server";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listAuditLogs } from "@/features/audit/service";
import { apiHandler, searchParams } from "@/lib/api/handler";

export const GET = apiHandler({ route: "/api/v1/audit-logs" }, async (request, { actor }) =>
    NextResponse.json(await listAuditLogs(actor, listAuditLogsQuery.parse(searchParams(request)))),
);
