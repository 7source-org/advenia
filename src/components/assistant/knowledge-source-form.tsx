"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTimeZone, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Controller, FormProvider, useForm } from "react-hook-form";
import { FormDialogFooter, useDialogForm } from "@/components/form-dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { knowledgeSourceForm } from "@/features/assistant/schemas";
import { useApiRequest } from "@/hooks/use-api-request";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { knowledgeRoot, type KnowledgeSource, type SourceValues } from "./knowledge-api";
import { KeptReaders, SourceAudienceFields } from "./knowledge-source-audience";
import { SourceContentFields } from "./knowledge-source-content";
import type { SourceFormProps } from "./knowledge-source-dialog";
import { SourceValidityFields } from "./knowledge-source-validity";
import { utcToZoned, zonedToUtc } from "./zoned-time";

/** The form of a source: of the one read, or empty for a new one. */
function valuesOf(source: KnowledgeSource | undefined, categoryId: string, zone: string): SourceValues {
    return {
        title: source?.title ?? "",
        categoryId: source?.categoryId ?? categoryId,
        kind: source?.url ? "url" : source?.file ? "file" : "text",
        question: source?.question ?? "",
        // A web page's text is its last snapshot, read from the page: never edited here.
        text: source?.url ? "" : (source?.text ?? ""),
        uploadId: undefined,
        file: source?.file ?? false,
        url: source?.url ?? "",
        refreshHours: Math.round((source?.refreshMinutes ?? 1440) / 60),
        visibility: source?.visibility ?? "church",
        targets: source?.targets ?? [],
        startsAt: source ? utcToZoned(source.startsAt, zone) : "",
        endsAt: source ? utcToZoned(source.endsAt, zone) : "",
        priority: source?.priority ?? 0,
        published: source?.published ?? false,
    };
}

/**
 * The fields of a new source, or of the one read (`record`), whose version goes with the save. Each kind of content keeps
 * what was given to it until the dialog closes, and only the chosen one is checked and sent.
 */
export function KnowledgeSourceForm({
    churchId,
    record: read,
    categories,
    ministries,
    choosesPeople,
    onSaved,
}: SourceFormProps & { record?: KnowledgeSource }) {
    const t = useTranslations("Knowledge");
    const validation = useTranslations("Validation");
    const zone = useTimeZone() ?? "UTC";
    const request = useApiRequest();
    const id = useId();
    const [record] = useState(read);
    const form = useForm<SourceValues>({
        resolver: zodResolver(knowledgeSourceForm(validation)),
        defaultValues: valuesOf(record, categories[0]?.id ?? "", zone),
    });
    const { dirtyFields: dirty, isDirty, isSubmitting } = form.formState;
    const { close } = useDialogForm({ dirty: isDirty, saving: isSubmitting });
    const readers = record?.visibility === "persons" ? record.targetNames : [];

    async function submit(values: SourceValues) {
        // Only a text has a question.
        const content = {
            text: { text: values.text, question: values.question || null },
            file: { ...(values.uploadId && { uploadId: values.uploadId }), question: null },
            url: { url: values.url, refreshMinutes: values.refreshHours * 60, question: null },
        }[values.kind];
        const contentChanged =
            dirty.kind || { text: dirty.text || dirty.question, file: dirty.uploadId, url: dirty.url || dirty.refreshHours }[values.kind];
        const all = {
            title: values.title,
            categoryId: values.categoryId,
            visibility: values.visibility,
            targets: values.visibility === "ministries" || values.visibility === "persons" ? values.targets : [],
            startsAt: zonedToUtc(values.startsAt, zone),
            endsAt: zonedToUtc(values.endsAt, zone),
            priority: values.priority,
            published: values.published,
        };
        // An edit sends only what changed: an untouched validity keeps its stored seconds.
        const changed = Object.fromEntries(
            Object.entries(all).filter(
                ([key]) => !record || (key === "targets" ? dirty.targets || dirty.visibility : dirty[key as keyof typeof all]),
            ),
        );
        const result = await request(knowledgeRoot(churchId) + "sources" + (record ? "/" + record.id : ""), {
            method: record ? "PATCH" : "POST",
            version: record?.updatedAt,
            body: { ...changed, ...((!record || contentChanged) && content) },
        });
        if (!result.ok) return applyRefusal(form, result);
        close();
        onSaved();
    }

    const categoryItems = Object.fromEntries(categories.map((category) => [category.id, category.title]));
    return (
        <FormProvider {...form}>
            <form method="post" noValidate onSubmit={form.handleSubmit(submit)} className="grid gap-4">
                <Controller
                    name="title"
                    control={form.control}
                    render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                            <FieldLabel htmlFor={`${id}-title`}>{t("source")}</FieldLabel>
                            <Input {...field} id={`${id}-title`} aria-invalid={fieldState.invalid} />
                            <FieldError errors={[fieldState.error]} />
                        </Field>
                    )}
                />
                <Controller
                    name="categoryId"
                    control={form.control}
                    render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                            <FieldLabel htmlFor={`${id}-category`}>{t("category")}</FieldLabel>
                            <Select
                                items={categoryItems}
                                value={field.value || null}
                                onValueChange={(value) => field.onChange(value ?? "")}>
                                <SelectTrigger id={`${id}-category`} className="w-full" aria-invalid={fieldState.invalid}>
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {categories.map((category) => (
                                        <SelectItem key={category.id} value={category.id}>
                                            {category.title}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                            <FieldError errors={[fieldState.error]} />
                        </Field>
                    )}
                />
                <SourceContentFields />
                {record?.visibility === "persons" && !choosesPeople ? (
                    <KeptReaders readers={readers} />
                ) : (
                    <SourceAudienceFields churchId={churchId} ministries={ministries} choosesPeople={choosesPeople} readers={readers} />
                )}
                <SourceValidityFields />
                <FormDialogFooter submitLabel={t("saveSource")} failure={failureOf(form)} />
            </form>
        </FormProvider>
    );
}
