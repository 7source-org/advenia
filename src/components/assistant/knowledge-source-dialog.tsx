"use client";
import { useEffect, useId, useRef, useState } from "react";
import { useTimeZone, useTranslations } from "next-intl";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { XIcon } from "lucide-react";
import type { z } from "zod";
import { knowledgeSourceForm, type sourceView } from "@/features/assistant/schemas";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from "@/components/ui/combobox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { FileUpload } from "@/components/file-upload";
import { ifMatch, knowledgeRequest, useRefusal, type KnowledgeCategory, type KnowledgeSourceSummary } from "./knowledge-api";
import { utcToZoned, zonedToUtc } from "./zoned-time";

type Source = z.infer<typeof sourceView>;
type Values = z.input<ReturnType<typeof knowledgeSourceForm>>;
type Named = { id: string; name: string };
const visibilities = ["church", "leaders", "administrators", "ministries", "persons"] as const;
/** Typing pauses this long before searching people, so each keystroke isn't a request */
const searchDelay = 250;

const empty = (categoryId = ""): Values => ({
    title: "",
    categoryId,
    question: "",
    text: "",
    uploadId: undefined,
    file: false,
    url: "",
    refreshHours: 24,
    visibility: "church",
    targets: [],
    startsAt: "",
    endsAt: "",
    priority: 0,
    published: false,
});

/** Creates a source, or edits one read whole from the API (its text and named targets). */
export function KnowledgeSourceDialog({
    root,
    churchId,
    source,
    choices,
    ministries,
    onClose,
    onSaved,
}: {
    root: string;
    churchId: string;
    source: KnowledgeSourceSummary | "new" | undefined;
    choices: KnowledgeCategory[];
    ministries: Named[];
    onClose: () => void;
    onSaved: () => void;
}) {
    const t = useTranslations("Knowledge");
    const validation = useTranslations("Validation");
    const zone = useTimeZone() ?? "UTC";
    const refuse = useRefusal();
    const id = useId();
    const editing = source && source !== "new" ? source : undefined;
    // Mounted once per opened source (its key): an edit starts loading the whole source.
    const [loaded, setLoaded] = useState<Source>();
    const [loading, setLoading] = useState(!!editing);
    const [uploaded, setUploaded] = useState<string>();
    const [people, setPeople] = useState<Named[]>([]);
    const form = useForm<Values>({ resolver: zodResolver(knowledgeSourceForm(validation)), defaultValues: empty(choices[0]?.id) });

    useEffect(() => {
        if (!editing) return;
        const controller = new AbortController();
        knowledgeRequest<Source>(`${root}sources/${editing.id}`, { signal: controller.signal }).then((result) => {
            if (controller.signal.aborted) return;
            setLoading(false);
            if (!result.ok) return void refuse(result.code);
            const whole = result.body;
            setLoaded(whole);
            setPeople(whole.visibility === "persons" ? whole.targetNames : []);
            form.reset({
                title: whole.title,
                categoryId: whole.categoryId,
                question: whole.question ?? "",
                // A web page's text is its last snapshot, read from the page: never edited here.
                text: whole.url ? "" : (whole.text ?? ""),
                uploadId: undefined,
                file: whole.file,
                url: whole.url ?? "",
                refreshHours: Math.round((whole.refreshMinutes ?? 1440) / 60),
                visibility: whole.visibility,
                targets: whole.targets ?? [],
                startsAt: utcToZoned(whole.startsAt, zone),
                endsAt: utcToZoned(whole.endsAt, zone),
                priority: whole.priority ?? 0,
                published: whole.published,
            });
        });
        return () => controller.abort();
        // Load once per mounted source; the form and helpers are stable for it.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    async function submit(values: Values) {
        const dirty = form.formState.dirtyFields;
        const all = {
            title: values.title,
            categoryId: values.categoryId,
            question: values.question || null,
            ...(values.url
                ? { url: values.url, refreshMinutes: values.refreshHours * 60 }
                : values.uploadId
                  ? { uploadId: values.uploadId }
                  : values.text
                    ? { text: values.text }
                    : {}),
            visibility: values.visibility,
            targets: values.visibility === "ministries" || values.visibility === "persons" ? values.targets : [],
            startsAt: zonedToUtc(values.startsAt, zone),
            endsAt: zonedToUtc(values.endsAt, zone),
            priority: values.priority,
            published: values.published,
        };
        // An edit sends only what changed: an untouched validity keeps its stored seconds.
        const changed = editing
            ? Object.fromEntries(
                  Object.entries(all).filter(([key]) =>
                      key === "uploadId" || key === "text" || key === "url" || key === "refreshMinutes"
                          ? dirty.text || dirty.uploadId || dirty.url || dirty.refreshHours
                          : key === "targets"
                            ? dirty.targets || dirty.visibility
                            : dirty[key as keyof Values],
                  ),
              )
            : all;
        const result = await knowledgeRequest(root + "sources" + (editing ? "/" + editing.id : ""), {
            method: editing ? "PATCH" : "POST",
            headers: editing && loaded ? ifMatch(loaded.updatedAt) : {},
            body: JSON.stringify(changed),
        });
        if (result.ok) onSaved();
        else refuse(result.code);
    }

    const visibility = useWatch({ control: form.control, name: "visibility" });
    const uploadId = useWatch({ control: form.control, name: "uploadId" });
    const hasFile = useWatch({ control: form.control, name: "file" });
    const url = useWatch({ control: form.control, name: "url" });
    const categoryItems = Object.fromEntries(choices.map((category) => [category.id, category.title]));
    const visibilityItems = Object.fromEntries(visibilities.map((value) => [value, t(value)]));
    const text = (name: "title" | "question", label: string) => (
        <Controller
            name={name}
            control={form.control}
            render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor={`${id}-${name}`}>{label}</FieldLabel>
                    <Input
                        {...field}
                        id={`${id}-${name}`}
                        disabled={name === "question" && (!!uploadId || hasFile || !!url)}
                        aria-invalid={fieldState.invalid}
                    />
                    <FieldError errors={[fieldState.error]} />
                </Field>
            )}
        />
    );

    return (
        <Dialog open={!!source} onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
                <form method="post" noValidate onSubmit={form.handleSubmit(submit)} aria-busy={loading} className="grid gap-4">
                    <DialogHeader>
                        <DialogTitle>{t(editing ? "editSource" : "newSource")}</DialogTitle>
                    </DialogHeader>
                    {loading ? (
                        <p role="status" className="text-muted-foreground text-sm">
                            {t("loading")}
                        </p>
                    ) : (
                        <>
                            {text("title", t("source"))}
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
                            {text("question", t("question"))}
                            <Controller
                                name="text"
                                control={form.control}
                                render={({ field, fieldState }) => (
                                    <Field data-invalid={fieldState.invalid}>
                                        <FieldLabel htmlFor={`${id}-text`}>{t("text")}</FieldLabel>
                                        <Textarea
                                            {...field}
                                            id={`${id}-text`}
                                            disabled={!!uploadId || !!url}
                                            rows={5}
                                            aria-invalid={fieldState.invalid}
                                        />
                                        <FieldError errors={[fieldState.error]} />
                                    </Field>
                                )}
                            />
                            <Field>
                                <FieldDescription>{hasFile && !uploadId ? t("fileAttached") : t("file")}</FieldDescription>
                                <FileUpload
                                    accept=".pdf,.docx,.txt,.md"
                                    onUploaded={(file) => {
                                        setUploaded(file.fileName);
                                        form.setValue("uploadId", file.id, { shouldDirty: true });
                                        form.setValue("text", "", { shouldDirty: true });
                                        form.setValue("question", "", { shouldDirty: true });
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
                            </Field>
                            <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
                                <Controller
                                    name="url"
                                    control={form.control}
                                    render={({ field, fieldState }) => (
                                        <Field data-invalid={fieldState.invalid}>
                                            <FieldLabel htmlFor={`${id}-url`}>{t("webPage")}</FieldLabel>
                                            <Input
                                                {...field}
                                                id={`${id}-url`}
                                                type="url"
                                                inputMode="url"
                                                placeholder="https://"
                                                disabled={!!uploadId}
                                                aria-describedby={`${id}-url-help`}
                                                aria-invalid={fieldState.invalid}
                                                onChange={(event) => {
                                                    field.onChange(event);
                                                    if (event.target.value) {
                                                        form.setValue("text", "", { shouldDirty: true });
                                                        form.setValue("question", "", { shouldDirty: true });
                                                    }
                                                }}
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
                                                type="number"
                                                min={1}
                                                max={720}
                                                disabled={!url}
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
                                                        <FieldLabel
                                                            id={`${id}-ministry-${ministry.id}-label`}
                                                            htmlFor={`${id}-ministry-${ministry.id}`}>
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
                                                            <Badge variant="secondary" className="gap-1">
                                                                {person.name}
                                                                <button
                                                                    type="button"
                                                                    aria-label={t("removePerson", { name: person.name })}
                                                                    onClick={() =>
                                                                        field.onChange(field.value.filter((target) => target !== person.id))
                                                                    }>
                                                                    <XIcon className="size-3" />
                                                                </button>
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
                                                <Input
                                                    {...field}
                                                    id={`${id}-${name}`}
                                                    type="datetime-local"
                                                    aria-invalid={fieldState.invalid}
                                                />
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
                        </>
                    )}
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={onClose}>
                            {t("cancel")}
                        </Button>
                        <Button type="submit" disabled={loading || form.formState.isSubmitting} aria-busy={form.formState.isSubmitting}>
                            {t("saveSource")}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}

/** Finds a person of the Church by name, a page of matches at a time (never the whole list). */
export function PersonSearch({ id, churchId, onChoose }: { id: string; churchId: string; onChoose: (person: Named) => void }) {
    const t = useTranslations("Knowledge");
    const [found, setFound] = useState<Named[]>([]);
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
    const latest = useRef(0);
    useEffect(() => () => clearTimeout(timer.current), []);

    function search(value: string) {
        clearTimeout(timer.current);
        const request = ++latest.current;
        timer.current = setTimeout(async () => {
            const result = await knowledgeRequest<{ data: Named[] }>(`/api/v1/churches/${churchId}/persons/search`, {
                method: "POST",
                body: JSON.stringify({ pageSize: 20, search: value.trim() || undefined }),
            });
            if (request === latest.current && result.ok) setFound(result.body.data.map(({ id, name }) => ({ id, name })));
        }, searchDelay);
    }

    return (
        <Combobox<Named>
            items={found}
            filter={null}
            value={null}
            onValueChange={(person) => person && onChoose(person)}
            onInputValueChange={search}
            onOpenChange={(open) => open && search("")}
            itemToStringLabel={(person) => person.name}
            isItemEqualToValue={(a, b) => a.id === b.id}>
            <ComboboxInput id={id} placeholder={t("searchPeople")} />
            <ComboboxContent>
                <ComboboxEmpty>{t("noPeople")}</ComboboxEmpty>
                <ComboboxList>
                    {(person: Named) => (
                        <ComboboxItem key={person.id} value={person}>
                            {person.name}
                        </ComboboxItem>
                    )}
                </ComboboxList>
            </ComboboxContent>
        </Combobox>
    );
}
