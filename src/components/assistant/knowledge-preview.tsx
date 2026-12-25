"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import type { z } from "zod";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { knowledgePreviewForm, type knowledgeAnswerView } from "@/features/assistant/schemas";
import { useApiRequest } from "@/hooks/use-api-request";
import { applyRefusal, failureOf } from "@/lib/form-refusal";

type Answer = z.infer<typeof knowledgeAnswerView>;

/** Asks a question as an answer would find it, with drafts too, before publishing. */
export function KnowledgePreview({ root }: { root: string }) {
    const t = useTranslations("Knowledge");
    const validation = useTranslations("Validation");
    const locale = useLocale();
    const request = useApiRequest();
    const [answer, setAnswer] = useState<Answer>();
    const form = useForm({ resolver: zodResolver(knowledgePreviewForm(validation)), defaultValues: { question: "", drafts: true } });

    async function ask(values: { question: string; drafts: boolean }) {
        setAnswer(undefined);
        const result = await request<Answer>(root + "preview", {
            method: "POST",
            headers: { "Accept-Language": locale },
            body: values,
        });
        if (result.ok) setAnswer(result.data);
        else applyRefusal(form, result);
    }

    return (
        <section aria-labelledby="knowledge-preview" className="flex flex-col gap-3 border-t pt-4">
            <h3 id="knowledge-preview" className="font-medium">
                {t("preview")}
            </h3>
            <form method="post" noValidate onSubmit={form.handleSubmit(ask)} className="grid gap-3">
                <Controller
                    name="question"
                    control={form.control}
                    render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                            <FieldLabel htmlFor="knowledge-preview-question">{t("previewQuestion")}</FieldLabel>
                            <Input {...field} id="knowledge-preview-question" aria-invalid={fieldState.invalid} />
                            <FieldError errors={[fieldState.error]} />
                        </Field>
                    )}
                />
                <Controller
                    name="drafts"
                    control={form.control}
                    render={({ field }) => (
                        <Field orientation="horizontal">
                            <Checkbox
                                id="knowledge-preview-drafts"
                                aria-labelledby="knowledge-preview-drafts-label"
                                checked={field.value}
                                onCheckedChange={(checked) => field.onChange(checked === true)}
                            />
                            <FieldLabel id="knowledge-preview-drafts-label" htmlFor="knowledge-preview-drafts">
                                {t("drafts")}
                            </FieldLabel>
                        </Field>
                    )}
                />
                <ActionFailure failure={failureOf(form)} />
                <PendingButton type="submit" className="justify-self-start" pending={form.formState.isSubmitting}>
                    {t("ask")}
                </PendingButton>
            </form>
            <div role="status" aria-live="polite" className="flex flex-col gap-2">
                {form.formState.isSubmitting && <p className="text-muted-foreground text-sm">{t("loading")}</p>}
                {answer && (
                    <>
                        <p className="whitespace-pre-wrap">{answer.content}</p>
                        {answer.blocks.map((block, index) =>
                            block.type === "sources" ? (
                                <ul key={index} aria-label={block.title} className="text-muted-foreground list-disc pl-5 text-sm">
                                    {block.items.map((item, i) => (
                                        <li key={i}>{[item.label, item.detail].filter(Boolean).join(" · ")}</li>
                                    ))}
                                </ul>
                            ) : null,
                        )}
                    </>
                )}
            </div>
        </section>
    );
}
