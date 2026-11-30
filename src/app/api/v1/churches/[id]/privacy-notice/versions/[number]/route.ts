import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { noticeVersionNumberSchema } from "@/features/privacy/schemas";
import { getNoticeVersion } from "@/features/privacy/service";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; number: string };

export const GET = apiHandler<Params>(
    { route: "/api/v1/churches/[id]/privacy-notice/versions/[number]" },
    async (_request, { actor, params }) => {
        const context = await resolveChurchContext(actor, { id: params.id });
        return NextResponse.json(await getNoticeVersion(context, noticeVersionNumberSchema.parse(params.number)));
    },
);
