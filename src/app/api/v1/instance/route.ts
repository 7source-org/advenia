import { NextResponse } from "next/server";
import { getInstance } from "@/features/instance/service";
import { apiHandler, publicCaller } from "@/lib/api/handler";

/** Public: a client reads which Instance it is talking to before anyone signs in (ADR 0006). */
export const GET = apiHandler({ route: "/api/v1/instance", auth: false }, async (request, { actor }) => {
    publicCaller(request, actor);
    return NextResponse.json(getInstance());
});
