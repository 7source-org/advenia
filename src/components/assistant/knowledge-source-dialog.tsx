"use client";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { useTimeZone, useTranslations } from "next-intl";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { XIcon } from "lucide-react";
import type { z } from "zod";
import { knowledgeSourceForm, type sourceView } from "@/features/assistant/schemas";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { FileUpload } from "@/components/file-upload";
import type { KnowledgeCategory, KnowledgeSourceSummary } from "./knowledge-api";
import { useApiRequest } from "@/hooks/use-api-request";
import { ActionFailure } from "@/components/action-failure";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { PersonSearch } from "./person-search";
import { utcToZoned, zonedToUtc } from "./zoned-time";

type Source = z.infer<typeof sourceView>;
type Values = z.input<ReturnType<typeof knowledgeSourceForm>>;
type Named = { id: string; name: string };
const kinds = ["text", "file", "url"] as const;
const visibilities = ["church", "leaders", "administrators", "ministries", "persons"] as const;

/** The form of a source: of the one read, or empty for a new one. */
function valuesOf(source: Source | undefined, categoryId: string, zone: string): Values {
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

type SourceDialogProps = {
    root: string;
    churchId: string;
    source: KnowledgeSourceSummary | "new" | undefined;
    choices: KnowledgeCategory[];
    ministries: Named[];
    onClose: () => void;
    onSaved: () => void;
};

/** Creates a source, or edits one read whole from the API (its text and named targets). Its state is `useFormDialog`'s. */
export function KnowledgeSourceDialog({ open, opening, ...props }: SourceDialogProps & { open: boolean; opening: number }) {
    const title = useRef<HTMLHeadingElement>(null);
    return (
        <Dialog open={open} onOpenChange={(next) => !next && props.onClose()}>
            {/* While a source loads, the title has the focus: the buttons change with the answer. */}
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" initialFocus={props.source === "new" ? undefined : title}>
                <SourceDialogBody key={opening} {...props} title={title} />
            </DialogContent>
        </Dialog>
    );
}

function SourceDialogBody({ source, title, ...props }: SourceDialogProps & { title: RefObject<HTMLHeadingElement | null> }) {
    const t = useTranslations("Knowledge");
    const common = useTranslations("Common");
    const request = useApiRequest();
    const { root } = props;
    const [editing] = useState(source === "new" ? undefined : source?.id);
    // The source with its version, as read by this opening.
    const [record, setRecord] = useState<Source>();
    const [failure, setFailure] = useState<{ error: string; code?: string }>();
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        if (!editing) return;
        const controller = new AbortController();
        void request<Source>(`${root}sources/${editing}`, { signal: controller.signal }).then((result) => {
            if (controller.signal.aborted) return;
            if (result.ok) setRecord(result.data);
            else setFailure(result);
        });
        return () => controller.abort();
    }, [editing, root, attempt, request]);

    return (
        <>
            <DialogHeader>
                <DialogTitle ref={title} tabIndex={-1} className="outline-none">
                    {t(editing ? "editSource" : "newSource")}
                </DialogTitle>
            </DialogHeader>
            {!editing || record ? (
                <SourceForm {...props} record={record} />
            ) : (
                <>
                    {failure ? (
                        <div className="flex flex-col items-start gap-3">
                            <p role="alert" className="text-destructive text-sm">
                                {t("loadFailed")} {failure.error}
                            </p>
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() => {
                                    title.current?.focus();
                                    setFailure(undefined);
                                    setAttempt(attempt + 1);
                                }}>
                                {common("tryAgain")}
                            </Button>
                        </div>
                    ) : (
                        <p role="status" className="text-muted-foreground text-sm">
                            {t("loading")}
                        </p>
                    )}
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={props.onClose}>
                            {t("cancel")}
                        </Button>
                    </DialogFooter>
                </>
            )}
        </>
    );
}

/**
 * The fields of a new source, or of the one read (`record`), whose version goes with the save. Each kind of content keeps
 * what was given to it until the dialog closes, and only the chosen one is checked and sent.
 */
function SourceForm({
    root,
    churchId,
    record,
    choices,
    ministries,
    onClose,
    onSaved,
}: Omit<SourceDialogProps, "source"> & { record: Source | undefined }) {
    const t = useTranslations("Knowledge");
    const validation = useTranslations("Validation");
    const zone = useTimeZone() ?? "UTC";
    const request = useApiRequest();
    const id = useId();
    const [uploaded, setUploaded] = useState<string>();
    const [people, setPeople] = useState<Named[]>(record?.visibility === "persons" ? record.targetNames : []);
    const form = useForm<Values>({
        resolver: zodResolver(knowledgeSourceForm(validation)),
        defaultValues: valuesOf(record, choices[0]?.id ?? "", zone),
    });
    const { dirtyFields: dirty, isSubmitting } = form.formState;

    async function submit(values: Values) {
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
        const result = await request(root + "sources" + (record ? "/" + record.id : ""), {
            method: record ? "PATCH" : "POST",
            version: record?.updatedAt,
            body: { ...changed, ...((!record || contentChanged) && content) },
        });
        if (result.ok) onSaved();
        else applyRefusal(form, result);
    }

    const visibility = useWatch({ control: form.control, name: "visibility" });
    const uploadId = useWatch({ control: form.control, name: "uploadId" });
    const hasFile = useWatch({ control: form.control, name: "file" });
    const kind = useWatch({ control: form.control, name: "kind" });
    const categoryItems = Object.fromEntries(choices.map((category) => [category.id, category.title]));
    const kindNames = { text: t("kindText"), file: t("kindFile"), url: t("webPage") };
    const visibilityItems = Object.fromEntries(visibilities.map((value) => [value, t(value)]));
    const text = (name: "title" | "question", label: string) => (
        <Controller
            name={name}
            control={form.control}
            render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor={`${id}-${name}`}>{label}</FieldLabel>
                    <Input {...field} id={`${id}-${name}`} aria-invalid={fieldState.invalid} />
                    <FieldError errors={[fieldState.error]} />
                </Field>
            )}
        />
    );

    return (
        <form method="post" noValidate onSubmit={form.handleSubmit(submit)} className="grid gap-4">
            {text("title", t("source"))}
            <Controller
                name="categoryId"
                control={form.control}
                render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                        <FieldLabel htmlFor={`${id}-category`}>{t("category")}</FieldLabel>
                        <Select items={categoryItems} value={field.value || null} onValueChange={(value) => field.onChange(value ?? "")}>
                            <SelectTrigger id={`${id}-category`} className="w-full" aria-invalid={fieldState.invalid}>
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {choices.map((category) => (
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
            <Controller
                name="kind"
                control={form.control}
                render={({ field }) => (
                    <FieldSet className="gap-2">
                        <FieldLegend variant="label">{t("kind")}</FieldLegend>
                        <div className="flex flex-wrap gap-2">
                            {kinds.map((value) => (
                                <label key={value} className="flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm">
                                    <input
                                        type="radio"
                                        name={`${id}-kind`}
                                        className="accent-primary"
                                        checked={field.value === value}
                                        onChange={() => field.onChange(value)}
                                    />
                                    {kindNames[value]}
                                </label>
                            ))}
                        </div>
                    </FieldSet>
                )}
            />
            {/* Hidden, not removed: an upload goes on, and each kind keeps its fields. */}
            <div hidden={kind !== "text"} className="grid gap-4">
                {text("question", t("question"))}
                <Controller
                    name="text"
                    control={form.control}
                    render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                            <FieldLabel htmlFor={`${id}-text`}>{t("text")}</FieldLabel>
                            <Textarea {...field} id={`${id}-text`} rows={5} aria-invalid={fieldState.invalid} />
                            <FieldError errors={[fieldState.error]} />
                        </Field>
                    )}
                />
            </div>
            <Field hidden={kind !== "file"}>
                <FieldDescription>{hasFile && !uploadId ? t("fileAttached") : t("file")}</FieldDescription>
                <FileUpload
                    accept=".pdf,.docx,.txt,.md"
                    onUploaded={(file) => {
                        setUploaded(file.fileName);
                        form.setValue("uploadId", file.id, { shouldDirty: true, shouldValidate: true });
                    }}
                />
                {uploadId && (
                    <Button
                        type="button"
                        variant="outline"
                        className="justify-self-start"
                        onClick={() => {
                            setUploaded(undefined);
                            form.setValue("uploadId", undefined, { shouldDirty: true });
                        }}>
                        <XIcon /> {t("removeFile", { name: uploaded ?? "" })}
                    </Button>
                )}
                <FieldError errors={[form.formState.errors.uploadId]} />
            </Field>
            <div hidden={kind !== "url"} className="grid gap-4 sm:grid-cols-[1fr_10rem]">
                <Controller
                    name="url"
                    control={form.control}
                    render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                            <FieldLabel htmlFor={`${id}-url`}>{t("pageAddress")}</FieldLabel>
                            <Input
                                {...field}
                                id={`${id}-url`}
                                type="url"
                                inputMode="url"
                                placeholder="https://example.org/…"
                                aria-describedby={`${id}-url-help`}
                                aria-invalid={fieldState.invalid}
                            />
                            <FieldDescription id={`${id}-url-help`}>{t("webPageHelp")}</FieldDescription>
                            <FieldError errors={[fieldState.error]} />
                        </Field>
                    )}
                />
                <Controller
                    name="refreshHours"
                    control={form.control}
                    render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                            <FieldLabel htmlFor={`${id}-refresh`}>{t("refreshHours")}</FieldLabel>
                            <Input
                                id={`${id}-refresh`}
                                ref={field.ref}
                                type="number"
                                min={1}
                                max={720}
                                value={Number.isNaN(field.value) ? "" : field.value}
                                onChange={(event) => field.onChange(event.target.valueAsNumber)}
                                onBlur={field.onBlur}
                                aria-invalid={fieldState.invalid}
                            />
                            <FieldError errors={[fieldState.error]} />
                        </Field>
                    )}
                />
            </div>
            <Controller
                name="visibility"
                control={form.control}
                render={({ field }) => (
                    <Field>
                        <FieldLabel htmlFor={`${id}-visibility`}>{t("visibility")}</FieldLabel>
                        <Select
                            items={visibilityItems}
                            value={field.value}
                            onValueChange={(value) => {
                                field.onChange(value);
                                form.setValue("targets", [], { shouldDirty: true });
                                setPeople([]);
                            }}>
                            <SelectTrigger id={`${id}-visibility`} className="w-full">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {visibilities.map((value) => (
                                    <SelectItem key={value} value={value}>
                                        {t(value)}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </Field>
                )}
            />
            {visibility === "ministries" && (
                <Controller
                    name="targets"
                    control={form.control}
                    render={({ field, fieldState }) => (
                        <FieldSet data-invalid={fieldState.invalid}>
                            <FieldLegend variant="label">{t("chooseMinistries")}</FieldLegend>
                            <div className="grid max-h-48 gap-2 overflow-auto sm:grid-cols-2">
                                {ministries.map((ministry) => (
                                    <Field key={ministry.id} orientation="horizontal">
                                        <Checkbox
                                            id={`${id}-ministry-${ministry.id}`}
                                            aria-labelledby={`${id}-ministry-${ministry.id}-label`}
                                            checked={field.value.includes(ministry.id)}
                                            onCheckedChange={(checked) =>
                                                field.onChange(
                                                    checked
                                                        ? [...field.value, ministry.id]
                                                        : field.value.filter((target) => target !== ministry.id),
                                                )
                                            }
                                        />
                                        <FieldLabel id={`${id}-ministry-${ministry.id}-label`} htmlFor={`${id}-ministry-${ministry.id}`}>
                                            {ministry.name}
                                        </FieldLabel>
                                    </Field>
                                ))}
                            </div>
                            <FieldError errors={[fieldState.error]} />
                        </FieldSet>
                    )}
                />
            )}
            {visibility === "persons" && (
                <Controller
                    name="targets"
                    control={form.control}
                    render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                            <FieldLabel htmlFor={`${id}-people`}>{t("choosePeople")}</FieldLabel>
                            <PersonSearch
                                id={`${id}-people`}
                                churchId={churchId}
                                onChoose={(person) => {
                                    if (field.value.includes(person.id)) return;
                                    setPeople((chosen) => [...chosen, person]);
                                    field.onChange([...field.value, person.id]);
                                }}
                            />
                            <ul className="flex flex-wrap gap-2" aria-label={t("chosenPeople")}>
                                {people
                                    .filter((person) => field.value.includes(person.id))
                                    .map((person) => (
                                        <li key={person.id}>
                                            <Badge variant="secondary" className="h-7 gap-1 overflow-visible">
                                                {person.name}
                                                <Button
                                                    type="button"
                                                    variant="ghost"
                                                    size="icon-xs"
                                                    className="-mr-1.5"
                                                    aria-label={t("removePerson", { name: person.name })}
                                                    onClick={() => {
                                                        field.onChange(field.value.filter((target) => target !== person.id));
                                                        // The button goes away: the search is where another person is chosen
                                                        document.getElementById(`${id}-people`)?.focus();
                                                    }}>
                                                    <XIcon aria-hidden="true" />
                                                </Button>
                                            </Badge>
                                        </li>
                                    ))}
                            </ul>
                            <FieldError errors={[fieldState.error]} />
                        </Field>
                    )}
                />
            )}
            <div className="grid gap-3 sm:grid-cols-2">
                {(["startsAt", "endsAt"] as const).map((name) => (
                    <Controller
                        key={name}
                        name={name}
                        control={form.control}
                        render={({ field, fieldState }) => (
                            <Field data-invalid={fieldState.invalid}>
                                <FieldLabel htmlFor={`${id}-${name}`}>{t(name)}</FieldLabel>
                                <Input {...field} id={`${id}-${name}`} type="datetime-local" aria-invalid={fieldState.invalid} />
                                <FieldError errors={[fieldState.error]} />
                            </Field>
                        )}
                    />
                ))}
                <p className="text-muted-foreground text-sm sm:col-span-2">{t("timeZone", { zone })}</p>
            </div>
            <Controller
                name="priority"
                control={form.control}
                render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                        <FieldLabel htmlFor={`${id}-priority`}>{t("priority")}</FieldLabel>
                        <Input
                            {...field}
                            id={`${id}-priority`}
                            type="number"
                            min={0}
                            max={100}
                            aria-describedby={`${id}-priority-hint`}
                            aria-invalid={fieldState.invalid}
                            onChange={(event) => field.onChange(event.target.valueAsNumber)}
                            value={Number.isNaN(field.value) ? "" : field.value}
                        />
                        <FieldDescription id={`${id}-priority-hint`}>{t("priorityHint")}</FieldDescription>
                        <FieldError errors={[fieldState.error]} />
                    </Field>
                )}
            />
            <Controller
                name="published"
                control={form.control}
                render={({ field }) => (
                    <Field orientation="horizontal">
                        <Checkbox
                            id={`${id}-published`}
                            aria-labelledby={`${id}-published-label`}
                            checked={field.value}
                            onCheckedChange={(checked) => field.onChange(checked === true)}
                        />
                        <FieldLabel id={`${id}-published-label`} htmlFor={`${id}-published`}>
                            {t("published")}
                        </FieldLabel>
                    </Field>
                )}
            />
            <ActionFailure failure={failureOf(form)} />
            <DialogFooter>
                <Button type="button" variant="outline" onClick={onClose}>
                    {t("cancel")}
                </Button>
                <Button type="submit" disabled={isSubmitting} aria-busy={isSubmitting}>
                    {t("saveSource")}
                </Button>
            </DialogFooter>
        </form>
    );
}
