import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { removePersonSchema } from "@/features/privacy/schemas";
import { removeManagedData } from "@/features/privacy/service";
import { apiHandler, publicCaller } from "@/lib/api/handler";
export const POST = apiHandler<{ token: string }, false>(
    { route: "/api/v1/consent-management/[token]/remove", auth: false },
    async (request, { actor, params }) => {
        await removeManagedData(
            publicCaller(request, actor),
            params.token,
            removePersonSchema(await getTranslations({ locale: "en", namespace: "Validation" })).parse(await request.json()),
        );
        return new NextResponse(null, { status: 204 });
    },
);
