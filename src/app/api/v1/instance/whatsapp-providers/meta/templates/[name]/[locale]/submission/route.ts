import { NextResponse } from "next/server";
import { metaTemplateVariantParamsSchema } from "@/features/whatsapp/schemas";
import { submitMetaTemplate } from "@/features/whatsapp/service";
import { ApiError } from "@/lib/api/errors";
import { apiHandler } from "@/lib/api/handler";

export const POST = apiHandler<{ name: string; locale: string }>(
    { route: "/api/v1/instance/whatsapp-providers/meta/templates/[name]/[locale]/submission" },
    async (_request, { actor, params }) => {
        const variant = metaTemplateVariantParamsSchema.safeParse(params);
        if (!variant.success) throw ApiError.notFound("Template variant not found", "META_TEMPLATE_NOT_FOUND");
        return NextResponse.json(await submitMetaTemplate(actor, variant.data));
    },
);
