import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { swapChurchParams, swapOptionsQuery } from "@/features/swaps/schemas";
import { getSwapOptions } from "@/features/swaps/service";
import { apiHandler, searchParams } from "@/lib/api/handler";

const route = "/api/v1/churches/[id]/swaps/options";

export const GET = apiHandler<{ id: string }>({ route }, async (request, { actor, params }) => {
    const { id } = swapChurchParams.parse(params);
    const context = await resolveChurchContext(actor, { id });
    return NextResponse.json(await getSwapOptions(context, swapOptionsQuery.parse(searchParams(request))));
});
