import { NextResponse } from "next/server";
import { assignmentHistory, assignmentHistoryFile, assignmentHistoryFormat } from "@/features/reports/service";
import { fileResponse } from "@/lib/api/download";
import { apiHandler } from "@/lib/api/handler";

export const GET = apiHandler({ route: "/api/v1/me/assignment-history" }, async (request, { actor }) => {
    const format = assignmentHistoryFormat(request.headers.get("accept"));
    const history = await assignmentHistory(actor);
    if (format === "json") return NextResponse.json(history, { headers: { "Cache-Control": "private, no-store" } });
    return fileResponse(await assignmentHistoryFile(actor, history));
});
