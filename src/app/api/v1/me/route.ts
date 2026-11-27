import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { deleteAccountSchema } from "@/features/account/schemas";
import { deleteAccount } from "@/features/account/service";
import { getMyPerson } from "@/features/persons/service";
import { getCurrentUser } from "@/features/users/service";
import { apiHandler } from "@/lib/api/handler";

export const GET = apiHandler({ route: "/api/v1/me" }, async (_request, { actor }) => {
    const [user, person] = await Promise.all([getCurrentUser(actor), getMyPerson(actor)]);
    return NextResponse.json({ ...user, ...person, authenticatedVia: actor.via, scopes: actor.scopes });
});

export const DELETE = apiHandler({ route: "/api/v1/me" }, async (request, { actor }) => {
    const input = deleteAccountSchema(await getTranslations({ locale: "en", namespace: "Validation" })).parse(await request.json());
    await deleteAccount(actor, input);
    return new NextResponse(null, { status: 204 });
});
