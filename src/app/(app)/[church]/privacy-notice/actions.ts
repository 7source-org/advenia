"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { type PublishNoticeInput, type SaveNoticeDraftInput, publishNoticeSchema, saveNoticeDraftSchema } from "@/features/privacy/schemas";
import { pullNoticeReadyText, publishNotice, saveNoticeDraft } from "@/features/privacy/service";
import { runAction } from "@/lib/action";
import { requireActor } from "@/lib/auth";

/** Saves the draft; `version` = its updatedAt when loaded: STALE_RESOURCE if someone saved since. Returns the new one, with the texts as they were kept. */
export async function saveNoticeDraftAction(churchId: string, input: SaveNoticeDraftInput, version: string) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        const data = saveNoticeDraftSchema(await getTranslations("Validation")).parse(input);
        const draft = await saveNoticeDraft(context, data, new Date(version));
        return { texts: draft.texts, version: draft.updatedAt.toISOString() };
    });
}

/** Publishes the draft as the next version. */
export async function publishNoticeAction(churchId: string, input: PublishNoticeInput) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        const data = publishNoticeSchema(await getTranslations("Validation")).parse(input);
        const version = await publishNotice(context, data);
        // The Home's setup card goes away and the notice shows wherever it appears
        revalidatePath("/", "layout");
        return { number: version.number };
    });
}

/** Refreshes only the Church's default-language text and keeps the translations. */
export async function pullNoticeReadyTextAction(churchId: string, version: string) {
    return runAction(async () => {
        const draft = await pullNoticeReadyText(await resolveChurchContext(await requireActor(), { id: churchId }), new Date(version));
        revalidatePath("/", "layout");
        return { texts: draft.texts, version: draft.updatedAt.toISOString() };
    });
}
