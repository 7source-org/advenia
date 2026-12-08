import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { homeChurchParams } from "@/features/home/schemas";
import { getChurchHome } from "@/features/home/service";
import { apiHandler } from "@/lib/api/handler";

const route = "/api/v1/churches/[id]/home";

export const GET = apiHandler<{ id: string }>({ route }, async (_request, { actor, params }) => {
    const { id } = homeChurchParams.parse(params);
    const context = await resolveChurchContext(actor, { id });
    return NextResponse.json(await getChurchHome(context));
});
