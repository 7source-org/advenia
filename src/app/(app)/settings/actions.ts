"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { type DeleteAccountInput, deleteAccountSchema } from "@/features/account/schemas";
import { deleteAccount } from "@/features/account/service";
import { removeAvatar, setAvatar } from "@/features/avatars/service";
import { revokeOtherSessions, revokeSession } from "@/features/sessions/service";
import { type UpdatePreferencesInput, updatePreferencesSchema } from "@/features/preferences/schemas";
import { updatePreferences } from "@/features/preferences/service";
import { runAction } from "@/lib/action";
import { requireActor } from "@/lib/auth";

export async function savePreferencesAction(input: UpdatePreferencesInput) {
    return runAction(async () => {
        const actor = await requireActor();
        const preferences = await updatePreferences(actor, updatePreferencesSchema.parse(input));
        // Language and time zone affect every page
        revalidatePath("/", "layout");
        return preferences;
    });
}

export async function uploadAvatarAction(formData: FormData) {
    return runAction(
        async () => {
            const avatar = await setAvatar(await requireActor(), formData.get("file"));
            // The picture shows in the app shell (user menu)
            revalidatePath("/", "layout");
            return avatar;
        },
        { rateLimit: { points: 10, duration: 60, scope: "avatar" } },
    );
}

export async function removeAvatarAction() {
    return runAction(async () => {
        await removeAvatar(await requireActor());
        revalidatePath("/", "layout");
    });
}

export async function deleteAccountAction(input: DeleteAccountInput) {
    return runAction(async () => {
        const actor = await requireActor();
        await deleteAccount(actor, deleteAccountSchema(await getTranslations("Validation")).parse(input));
    });
}

export async function revokeSessionAction(id: string) {
    return runAction(async () => {
        await revokeSession(await requireActor(), id);
        revalidatePath("/settings");
    });
}

export async function revokeOtherSessionsAction() {
    return runAction(async () => {
        const result = await revokeOtherSessions(await requireActor());
        revalidatePath("/settings");
        return result;
    });
}
