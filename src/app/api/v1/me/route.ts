import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { deleteAccountSchema } from "@/features/account/schemas";
import { deleteAccount } from "@/features/account/service";
import { updateProfileSchema } from "@/features/persons/schemas";
import { getMyPerson, updateMyProfile } from "@/features/persons/service";
import { getCurrentUser } from "@/features/users/service";
import { apiHandler } from "@/lib/api/handler";
import type { Actor } from "@/lib/auth";

async function me(actor: Actor) {
    const [user, person] = await Promise.all([getCurrentUser(actor), getMyPerson(actor)]);
    return NextResponse.json({ ...user, ...person, authenticatedVia: actor.via, scopes: actor.scopes });
}

export const GET = apiHandler({ route: "/api/v1/me" }, async (_request, { actor }) => me(actor));

export const PATCH = apiHandler({ route: "/api/v1/me" }, async (request, { actor }) => {
    const input = updateProfileSchema(await getTranslations({ locale: "en", namespace: "Validation" })).parse(await request.json());
    await updateMyProfile(actor, input);
    return me(actor);
});

export const DELETE = apiHandler({ route: "/api/v1/me", sessionOnly: true, idempotency: false }, async (request, { actor }) => {
    const input = deleteAccountSchema(await getTranslations({ locale: "en", namespace: "Validation" })).parse(await request.json());
    await deleteAccount(actor, input);
    return new NextResponse(null, { status: 204 });
});
