import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveChurchContext } from "@/features/churches/service";
import { resendDeliveryLogEntry } from "@/features/notifications/service";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; deliveryId: string };

const params = z.object({ id: z.string(), deliveryId: z.uuid() });

export const POST = apiHandler<Params>(
    { route: "/api/v1/churches/[id]/delivery-log/[deliveryId]/resend" },
    async (_request, { actor, params: raw }) => {
        const { id, deliveryId } = params.parse(raw);
        const context = await resolveChurchContext(actor, { id });
        return NextResponse.json(await resendDeliveryLogEntry(context, deliveryId));
    },
);
