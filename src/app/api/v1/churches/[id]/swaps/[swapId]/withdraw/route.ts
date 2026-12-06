import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { swapParams } from "@/features/swaps/schemas";
import { withdrawSwap } from "@/features/swaps/service";
import { apiHandler } from "@/lib/api/handler";

const route = "/api/v1/churches/[id]/swaps/[swapId]/withdraw";

export const POST = apiHandler<{ id: string; swapId: string }>({ route }, async (_request, { actor, params }) => {
    const { id, swapId } = swapParams.parse(params);
    const context = await resolveChurchContext(actor, { id });
    return NextResponse.json(await withdrawSwap(context, swapId));
});
