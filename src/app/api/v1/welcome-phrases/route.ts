import { NextResponse } from "next/server";
import { welcomePhrasesQuery } from "@/features/welcome-phrases/schemas";
import { getWelcomePhrases } from "@/features/welcome-phrases/service";
import { apiHandler, publicCaller, searchParams } from "@/lib/api/handler";

/** Public: a client shows the phrase of its sign-in screen before anyone signs in. */
export const GET = apiHandler({ route: "/api/v1/welcome-phrases", auth: false }, async (request, { actor }) => {
    const caller = publicCaller(request, actor);
    const query = welcomePhrasesQuery.parse(searchParams(request));
    return NextResponse.json(await getWelcomePhrases(caller, query, request.headers.get("accept-language"), new Date()));
});
