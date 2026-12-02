import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { myAssignmentsQuery } from "@/features/schedules/schemas";
import { listMyAssignments } from "@/features/schedules/service";
import { serviceChurchParams } from "@/features/services/schemas";
import { apiHandler, searchParams } from "@/lib/api/handler";

const route = "/api/v1/churches/[id]/schedules/my-assignments";

export const GET = apiHandler<{ id: string }>({ route }, async (request, { actor, params }) => {
    const { id } = serviceChurchParams.parse(params);
    const context = await resolveChurchContext(actor, { id });
    return NextResponse.json(await listMyAssignments(context, myAssignmentsQuery.parse(searchParams(request))));
});
