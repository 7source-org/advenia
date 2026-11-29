import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { emailChangeSchema } from "@/features/persons/schemas";
import { requestEmailChange } from "@/features/persons/service";
import { apiHandler } from "@/lib/api/handler";

export const POST = apiHandler({ route: "/api/v1/me/email" }, async (request, { actor }) => {
    const input = emailChangeSchema(await getTranslations({ locale: "en", namespace: "Validation" })).parse(await request.json());
    await requestEmailChange(actor, input, request.headers);
    return NextResponse.json({ status: "pending" }, { status: 202 });
});
