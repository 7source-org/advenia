"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { type DeleteAccountInput, deleteAccountSchema } from "@/features/account/schemas";
import { deleteAccount } from "@/features/account/service";
import { removeAvatar, setAvatar } from "@/features/avatars/service";
import { type EmailChangeInput, type UpdateProfileInput, emailChangeSchema, updateProfileSchema } from "@/features/persons/schemas";
import { requestEmailChange, updateMyProfile } from "@/features/persons/service";
import { revokeOtherSessions, revokeSession } from "@/features/sessions/service";
import { type UpdatePreferencesInput, updatePreferencesSchema } from "@/features/preferences/schemas";
import { updatePreferences } from "@/features/preferences/service";
import { type DeclineAssignmentsInput, declineAssignmentsSchema } from "@/features/schedules/schemas";
import { declineMyAssignments } from "@/features/schedules/service";
import { type UnavailabilityFormOutput, updateUnavailabilitySchema, createUnavailabilitySchema } from "@/features/unavailability/schemas";
import { createMyUnavailability, deleteMyUnavailability, updateMyUnavailability } from "@/features/unavailability/service";
import { errorText, runAction } from "@/lib/action";
import { recordVersionSchema } from "@/lib/api/concurrency";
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

export async function saveProfileAction(input: UpdateProfileInput) {
    return runAction(async () => {
        const actor = await requireActor();
        const profile = await updateMyProfile(actor, updateProfileSchema(await getTranslations("Validation")).parse(input));
        // The name shows in the app shell (user menu)
        revalidatePath("/", "layout");
        return profile;
    });
}

/** Starts the e-mail change; a refusal keeps its code and details (`EMAIL_TAKEN` naming the Church) for the dialog. */
export async function requestEmailChangeAction(input: EmailChangeInput) {
    return runAction(async () => {
        const actor = await requireActor();
        await requestEmailChange(actor, emailChangeSchema(await getTranslations("Validation")).parse(input), await headers());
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

/** Declares one of the person's own; returns the published Assignments it covers, to offer to decline. */
export async function createMyUnavailabilityAction(input: UnavailabilityFormOutput) {
    return runAction(async () => {
        const actor = await requireActor();
        const saved = await createMyUnavailability(actor, createUnavailabilitySchema(await getTranslations("Validation")).parse(input));
        revalidatePath("/settings");
        return saved.affectedAssignments;
    });
}

/**
 * Declines the person's own Assignments, each as an ordinary decline: returns the ones declined and, for each of the others,
 * why it stays, in the person's language.
 */
export async function declineMyAssignmentsAction(assignments: DeclineAssignmentsInput["assignments"]) {
    return runAction(async () => {
        const { declined, failed } = await declineMyAssignments(await requireActor(), declineAssignmentsSchema.parse({ assignments }));
        // They show on Home, on the Schedules and in the menu's counts of each of their Churches
        revalidatePath("/", "layout");
        return { declined, failed: await Promise.all(failed.map(async ({ id, ...error }) => ({ id, error: await errorText(error) }))) };
    });
}

/**
 * Replaces every field of one of the person's own or a Church's for them; `version` is the row's `updatedAt` (ISO).
 * Returns the published Assignments the new period newly covers (none for a Church's).
 */
export async function updateMyUnavailabilityAction(id: string, input: UnavailabilityFormOutput, version: string) {
    return runAction(async () => {
        const actor = await requireActor();
        const changes = updateUnavailabilitySchema(await getTranslations("Validation")).parse(input);
        const saved = await updateMyUnavailability(actor, id, changes, recordVersionSchema.parse(version));
        revalidatePath("/settings");
        return saved.affectedAssignments;
    });
}

export async function deleteMyUnavailabilityAction(id: string, version: string) {
    return runAction(async () => {
        await deleteMyUnavailability(await requireActor(), id, recordVersionSchema.parse(version));
        revalidatePath("/settings");
    });
}
