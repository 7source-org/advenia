import { NextResponse } from "next/server";
import { declineAssignmentsSchema } from "@/features/schedules/schemas";
import { declineMyAssignments } from "@/features/schedules/service";
import { optionalJson } from "@/lib/api/body";
import { apiHandler } from "@/lib/api/handler";

export const POST = apiHandler({ route: "/api/v1/me/assignments/decline" }, async (request, { actor }) =>
    NextResponse.json(await declineMyAssignments(actor, declineAssignmentsSchema.parse(await optionalJson(request)))),
);
