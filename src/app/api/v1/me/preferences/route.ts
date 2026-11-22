import { NextResponse } from "next/server";
import { updatePreferencesSchema } from "@/features/preferences/schemas";
import { getPreferences, updatePreferences } from "@/features/preferences/service";
import { apiHandler } from "@/lib/api/handler";

export const GET = apiHandler({ route: "/api/v1/me/preferences" }, async (_request, { actor }) =>
    NextResponse.json(await getPreferences(actor)),
);

export const PATCH = apiHandler({ route: "/api/v1/me/preferences" }, async (request, { actor }) => {
    const input = updatePreferencesSchema.parse(await request.json());
    return NextResponse.json(await updatePreferences(actor, input));
});
