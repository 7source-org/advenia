import { NextResponse } from "next/server";
import { taskControl } from "@/features/assistant/schemas";
import { controlTask, getTask } from "@/features/assistant/service";
import { apiHandler } from "@/lib/api/handler";
type Params = { id: string; taskId: string };
const route = "/api/v1/me/assistant/[id]/tasks/[taskId]";
export const GET = apiHandler<Params>({ route, sessionOnly: true }, async (_request, { actor, params }) =>
    NextResponse.json(await getTask(actor, params.id, params.taskId), { headers: { "Cache-Control": "no-store" } }),
);
export const POST = apiHandler<Params>({ route, sessionOnly: true }, async (request, { actor, params }) =>
    NextResponse.json(await controlTask(actor, params.id, params.taskId, taskControl.parse(await request.json()))),
);
