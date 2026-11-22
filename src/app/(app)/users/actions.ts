"use server";

import { revalidatePath } from "next/cache";
import { getLocale, getTranslations } from "next-intl/server";
import { type InviteUserInput, type UpdateUserInput, inviteUserSchema, updateUserSchema } from "@/features/users/schemas";
import { inviteUser, updateUser } from "@/features/users/service";
import { runAction } from "@/lib/action";
import { requireActor } from "@/lib/auth";
import { isLocale } from "@/i18n/config";

export async function inviteUserAction(input: InviteUserInput) {
    return runAction(async () => {
        const actor = await requireActor();
        const data = inviteUserSchema(await getTranslations("Validation")).parse(input);
        // The invite e-mail goes out in the admin's current language unless the form chose another
        const locale = await getLocale();
        const user = await inviteUser(actor, { ...data, locale: data.locale ?? (isLocale(locale) ? locale : undefined) });
        revalidatePath("/users");
        return user;
    });
}

/** `version` = the user's updatedAt when the screen loaded: fails with STALE_RESOURCE if someone changed it since. */
export async function updateUserAction(id: string, input: UpdateUserInput, version: string) {
    return runAction(async () => {
        const actor = await requireActor();
        const user = await updateUser(actor, id, updateUserSchema.parse(input), new Date(version));
        revalidatePath("/users");
        return user;
    });
}
