import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { deliveryLogQuery } from "@/features/notifications/schemas";
import { listDeliveryLog } from "@/features/notifications/service";
import { apiHandler, searchParams } from "@/lib/api/handler";

type Params = { id: string };

export const GET = apiHandler<Params>({ route: "/api/v1/churches/[id]/delivery-log" }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    return NextResponse.json(await listDeliveryLog(context, deliveryLogQuery.parse(searchParams(request))));
});
