import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { createSwapSchema, listSwapsQuery, swapChurchParams } from "@/features/swaps/schemas";
import { createSwap, listSwaps } from "@/features/swaps/service";
import { optionalJson } from "@/lib/api/body";
import { apiHandler, searchParams } from "@/lib/api/handler";

const route = "/api/v1/churches/[id]/swaps";

export const GET = apiHandler<{ id: string }>({ route }, async (request, { actor, params }) => {
    const { id } = swapChurchParams.parse(params);
    const context = await resolveChurchContext(actor, { id });
    return NextResponse.json(await listSwaps(context, listSwapsQuery.parse(searchParams(request))));
});

export const POST = apiHandler<{ id: string }>({ route }, async (request, { actor, params }) => {
    const { id } = swapChurchParams.parse(params);
    const context = await resolveChurchContext(actor, { id });
    const t = await getTranslations({ locale: "en", namespace: "Validation" });
    const input = createSwapSchema(t).parse(await optionalJson(request));
    return NextResponse.json(await createSwap(context, input), { status: 201 });
});
