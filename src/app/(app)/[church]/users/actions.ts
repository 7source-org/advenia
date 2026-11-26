"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import {
    type InviteToChurchInput,
    type UpdateChurchLoginInput,
    inviteToChurchSchema,
    updateChurchLoginSchema,
} from "@/features/churches/schemas";
import { inviteToChurch, resolveChurchContext, updateChurchLogin } from "@/features/churches/service";
import { runAction } from "@/lib/action";
import { requireActor } from "@/lib/auth";

export async function inviteToChurchAction(churchId: string, input: InviteToChurchInput) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        const login = await inviteToChurch(context, inviteToChurchSchema(await getTranslations("Validation")).parse(input));
        revalidatePath(`/${context.church.slug}/users`);
        return login;
    });
}

/** `version` = the Link's updatedAt when the screen loaded: fails with STALE_RESOURCE if someone changed it since. */
export async function updateChurchLoginAction(churchId: string, userId: string, input: UpdateChurchLoginInput, version: string) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        const login = await updateChurchLogin(context, userId, updateChurchLoginSchema.parse(input), new Date(version));
        // Roles change what the Church's pages show (the banner, the actions)
        revalidatePath(`/${context.church.slug}`, "layout");
        return login;
    });
}

/** The read-only banner's "name myself administrator": an Instance administrator takes the role in this Church. */
export async function nameMyselfAdministratorAction(churchId: string) {
    return runAction(async () => {
        const actor = await requireActor();
        const context = await resolveChurchContext(actor, { id: churchId });
        const login = await updateChurchLogin(context, actor.userId, { churchAdministrator: true });
        revalidatePath(`/${context.church.slug}`, "layout");
        return login;
    });
}
