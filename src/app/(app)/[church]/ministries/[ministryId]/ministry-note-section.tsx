"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { MINISTRY_NOTE_MAX_LENGTH, type MinistryNoteInput, ministryNoteSchema } from "@/features/ministries/schemas";
import { usePageRecord } from "@/hooks/use-page-record";
import { useServerAction } from "@/hooks/use-server-action";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { updateMinistryNoteAction } from "../actions";

type FormValues = { note: string | null };

/**
 * The note this Ministry's Assignment Notifications and reminders carry: seen by everyone linked to the Church, written
 * by its leaders and the Church administrators.
 */
export function MinistryNoteSection({
    churchId,
    ministryId,
    note,
    version,
    canEdit,
}: {
    churchId: string;
    ministryId: string;
    note: string | null;
    version: string;
    canEdit: boolean;
}) {
    const t = useTranslations("Ministries");
    const tCommon = useTranslations("Common");
    const validation = useTranslations("Validation");
    const call = useServerAction();
    const form = useForm<FormValues, unknown, MinistryNoteInput>({
        resolver: zodResolver(ministryNoteSchema(validation)),
        defaultValues: { note: note ?? "" },
    });

    const page = usePageRecord(form, { values: { note: note ?? "" }, version }, () => form.setFocus("note"));
    const { ask, question } = useUnsavedChanges(canEdit && form.formState.isDirty, { staysOnPage: true });

    async function submit(values: MinistryNoteInput) {
        const typed = form.getValues();
        const result = await call(updateMinistryNoteAction, churchId, ministryId, values, page.version());
        if (!result.ok) return applyRefusal(form, result);
        page.stored(typed, { values: { note: result.data.note ?? "" }, version: result.data.version });
        toast.success(t("noteSaved"));
    }

    return (
        <section aria-labelledby="ministry-note" className="flex max-w-2xl flex-col gap-4">
            <div className="flex flex-col gap-1">
                <h2 id="ministry-note" className="text-lg font-semibold">
                    {t("noteTitle")}
                </h2>
                <p className="text-sm text-muted-foreground">{t("noteDescription")}</p>
            </div>
            {canEdit ? (
                <form method="post" onSubmit={form.handleSubmit(submit)} noValidate className="flex flex-col gap-3">
                    <Controller
                        name="note"
                        control={form.control}
                        render={({ field, fieldState }) => (
                            <Field data-invalid={fieldState.invalid}>
                                <FieldLabel htmlFor="ministry-note-text">{t("noteLabel")}</FieldLabel>
                                <Textarea
                                    id="ministry-note-text"
                                    name={field.name}
                                    value={field.value ?? ""}
                                    onChange={field.onChange}
                                    onBlur={field.onBlur}
                                    ref={field.ref}
                                    rows={3}
                                    maxLength={MINISTRY_NOTE_MAX_LENGTH}
                                    placeholder={t("notePlaceholder")}
                                    aria-invalid={fieldState.invalid}
                                />
                                <FieldDescription>{t("noteHint", { max: MINISTRY_NOTE_MAX_LENGTH })}</FieldDescription>
                                <FieldError errors={[fieldState.error]} />
                            </Field>
                        )}
                    />
                    <ActionFailure failure={failureOf(form)} current={{ load: () => ask(page.load), loading: page.loading }} />
                    <div>
                        <PendingButton
                            type="submit"
                            pending={form.formState.isSubmitting}
                            pendingLabel={tCommon("saving")}
                            disabled={!form.formState.isDirty}>
                            {t("noteSave")}
                        </PendingButton>
                    </div>
                </form>
            ) : (
                <p className={note ? "break-words whitespace-pre-line" : "text-muted-foreground"}>{note ?? t("noNote")}</p>
            )}
            {question}
        </section>
    );
}
