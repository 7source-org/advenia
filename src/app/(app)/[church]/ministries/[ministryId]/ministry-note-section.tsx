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
import { usePageForm } from "@/hooks/use-page-form";
import { useServerAction } from "@/hooks/use-server-action";
import { failureOf } from "@/lib/form-refusal";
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

    const page = usePageForm(form, { values: { note: note ?? "" }, version }, { focus: "note" });

    async function submit(values: MinistryNoteInput) {
        const result = await page.save(
            (version) => call(updateMinistryNoteAction, churchId, ministryId, values, version),
            ({ note, version }) => ({ values: { note: note ?? "" }, version }),
        );
        if (result.ok) toast.success(t("noteSaved"));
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
                    <ActionFailure failure={failureOf(form)} current={page.current} />
                    <div className="flex flex-wrap items-center gap-3">
                        <PendingButton
                            type="submit"
                            pending={form.formState.isSubmitting}
                            pendingLabel={tCommon("saving")}
                            disabled={!form.formState.isDirty}>
                            {t("noteSave")}
                        </PendingButton>
                        {!form.formState.isDirty && <p className="text-sm text-muted-foreground">{t("noteUnchanged")}</p>}
                    </div>
                </form>
            ) : (
                <p className={note ? "break-words whitespace-pre-line" : "text-muted-foreground"}>{note ?? t("noNote")}</p>
            )}
            {page.question}
        </section>
    );
}
