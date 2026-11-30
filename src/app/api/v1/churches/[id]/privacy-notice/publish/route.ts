import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { publishNoticeSchema } from "@/features/privacy/schemas";
import { publishNotice } from "@/features/privacy/service";
import { optionalJson } from "@/lib/api/body";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string };

export const POST = apiHandler<Params>({ route: "/api/v1/churches/[id]/privacy-notice/publish" }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const t = await getTranslations({ locale: "en", namespace: "Validation" });
    // No body publishes with no summary
    const version = await publishNotice(context, publishNoticeSchema(t).parse(await optionalJson(request)));
    return NextResponse.json(version, { status: 201 });
});
