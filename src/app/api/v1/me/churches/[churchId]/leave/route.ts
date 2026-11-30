import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { removePersonSchema } from "@/features/privacy/schemas";
import { leaveChurch } from "@/features/privacy/service";
import { apiHandler } from "@/lib/api/handler";
export const POST = apiHandler<{ churchId: string }>(
    { route: "/api/v1/me/churches/[churchId]/leave" },
    async (request, { actor, params }) => {
        await leaveChurch(
            actor,
            params.churchId,
            removePersonSchema(await getTranslations({ locale: "en", namespace: "Validation" })).parse(await request.json()),
        );
        return new NextResponse(null, { status: 204 });
    },
);
