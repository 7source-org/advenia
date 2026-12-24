"use client";
import { createContext, startTransition, use, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import type { z } from "zod";
import { knowledgeCategoryForm, knowledgePreviewForm, type knowledgeAnswerView, type KnowledgeUsage } from "@/features/assistant/schemas";
import { PendingButton } from "@/components/pending-button";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useApiRequest } from "@/hooks/use-api-request";
import { useFocusWhenGone } from "@/hooks/use-focus-when-gone";
import { useFormDialog } from "@/hooks/use-form-dialog";
import { ActionFailure, toastFailure } from "@/components/action-failure";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { AddressDataTable, CallbackDataTable, type DataTableColumn } from "@/components/data-table";
import { KnowledgeSourceDialog } from "./knowledge-source-dialog";
import type { ConfirmResult } from "@/hooks/use-confirm";
import type { KnowledgeCategory, KnowledgeSourceSummary } from "./knowledge-api";
import {
    KnowledgeDelegates,
    KnowledgeHeader,
    KnowledgeHistory,
    KnowledgeQuotaStatus,
    Moment,
    type KnowledgeDelegate,
} from "./knowledge-governance";

type Answer = z.infer<typeof knowledgeAnswerView>;
type Page<T> = { data: T[]; pagination: { page: number; pageSize: number; total: number } };
type Item = { kind: "categories"; item: KnowledgeCategory } | { kind: "sources"; item: KnowledgeSourceSummary };

export const sourceSortFields = ["title", "status", "priority", "updatedAt"] as const;
const categoryPageSize = 10;

type SourceActs = {
    editable: (source: KnowledgeSourceSummary) => boolean;
    approvable: (source: KnowledgeSourceSummary) => boolean;
    removable: (source: KnowledgeSourceSummary) => boolean;
    edit: (source: KnowledgeSourceSummary) => void;
    act: (source: KnowledgeSourceSummary, action: "approve" | "refresh") => Promise<void>;
    remove: (source: KnowledgeSourceSummary) => void;
};
/** What the rows of the sources need from the screen. In a context, not in the columns, because it is new on each render. */
const SourcesContext = createContext<SourceActs | null>(null);

function CategoryActions({
    category,
    edit,
    remove,
}: {
    category: KnowledgeCategory;
    edit: (category: KnowledgeCategory) => void;
    remove: (item: Item) => void;
}) {
    const t = useTranslations("Knowledge");
    return (
        <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => edit(category)}>
                {t("edit", { title: category.title })}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => remove({ kind: "categories", item: category })}>
                {t("remove", { title: category.title })}
            </Button>
        </div>
    );
}

const categoryColumnsFor = (
    edit: (category: KnowledgeCategory) => void,
    remove: (item: Item) => void,
): DataTableColumn<KnowledgeCategory>[] => [
    { accessorKey: "title", header: () => <KnowledgeHeader column="category" /> },
    {
        id: "actions",
        header: () => <KnowledgeHeader column="actions" />,
        cell: ({ row }) => <CategoryActions category={row.original} edit={edit} remove={remove} />,
    },
];

type SourceProps = { source: KnowledgeSourceSummary };

function SourceTitle({ source }: SourceProps) {
    const t = useTranslations("Knowledge");
    return (
        <span className="flex flex-wrap items-center gap-1 break-words">
            {source.title}
            {source.file && <Badge variant="outline">{t("document")}</Badge>}
            {source.url && <Badge variant="outline">{t("webPage")}</Badge>}
            {source.approval === "pending" && <Badge variant="secondary">{t("awaitingApproval")}</Badge>}
        </span>
    );
}

function SourceStatus({ source }: SourceProps) {
    const t = useTranslations("Knowledge");
    const format = useFormatter();
    return (
        <div className="flex flex-col gap-1">
            <span>{t(source.status)}</span>
            <span className="text-muted-foreground text-xs">
                {t(source.published ? "published" : "draft")} · {t(source.visibility)}
            </span>
            {source.fetchError && <span className="text-destructive text-xs">{t(`fetchErrors.${source.fetchError}`)}</span>}
            {source.url && source.fetchedAt && (
                <span className="text-muted-foreground text-xs">
                    {t("readAt", {
                        date: format.dateTime(new Date(source.fetchedAt), "tableTime"),
                    })}
                </span>
            )}
        </div>
    );
}

/** Approves a change or reads the page again, once: it works until the list shows the result, with the new version. */
function SourceAct({ source, action, next }: SourceProps & { action: "approve" | "refresh"; next: () => HTMLElement | null | undefined }) {
    const t = useTranslations("Knowledge");
    const { act } = use(SourcesContext)!;
    const [pending, start] = useTransition();
    const button = useRef<HTMLButtonElement>(null);
    // Once approved there is nothing else to approve
    useFocusWhenGone(button, next);
    return (
        <PendingButton
            ref={button}
            size="sm"
            variant={action === "approve" ? "default" : "outline"}
            pending={pending}
            onClick={() => start(() => act(source, action))}>
            {t(action === "approve" ? "approve" : "refreshPage", { title: source.title })}
        </PendingButton>
    );
}

function SourceActions({ source }: SourceProps) {
    const t = useTranslations("Knowledge");
    const { editable, approvable, removable, edit, remove } = use(SourcesContext)!;
    const group = useRef<HTMLDivElement>(null);
    const first = () => group.current?.querySelector("button");
    return (
        <div ref={group} className="flex flex-wrap gap-2">
            {editable(source) && (
                <Button size="sm" variant="outline" onClick={() => edit(source)}>
                    {t("edit", { title: source.title })}
                </Button>
            )}
            {approvable(source) && <SourceAct source={source} action="approve" next={first} />}
            {source.url && <SourceAct source={source} action="refresh" next={first} />}
            {removable(source) && (
                <Button size="sm" variant="ghost" onClick={() => remove(source)}>
                    {t("remove", { title: source.title })}
                </Button>
            )}
        </div>
    );
}

const sourceColumns: DataTableColumn<KnowledgeSourceSummary>[] = [
    { accessorKey: "title", header: () => <KnowledgeHeader column="source" />, cell: ({ row }) => <SourceTitle source={row.original} /> },
    { accessorKey: "status", header: () => <KnowledgeHeader column="status" />, cell: ({ row }) => <SourceStatus source={row.original} /> },
    { accessorKey: "priority", header: () => <KnowledgeHeader column="priorityColumn" /> },
    {
        accessorKey: "updatedAt",
        header: () => <KnowledgeHeader column="updated" />,
        cell: ({ row }) => <Moment value={row.original.updatedAt} />,
    },
    { id: "actions", header: () => <KnowledgeHeader column="actions" />, cell: ({ row }) => <SourceActions source={row.original} /> },
];

/**
 * A Church's knowledge: its categories and sources, page by page as the service serves them, and a test of a question
 * against live sources or drafts before publication. A Church administrator also manages delegations, approves
 * delegated changes and reads the change history and quotas; a delegated editor sees only their categories' sources.
 */
export function Knowledge({
    churchId,
    categories,
    choices,
    sources,
    sort,
    ministries,
    administrator = true,
    modes = {},
    delegates = [],
    usage,
    approval,
}: {
    churchId: string;
    administrator?: boolean;
    /** A delegated editor's categories and how each publishes */
    modes?: Record<string, "direct" | "approval">;
    delegates?: KnowledgeDelegate[];
    usage?: KnowledgeUsage;
    /** The list shows only the changes awaiting approval */
    approval?: "pending";
    categories: Page<KnowledgeCategory>;
    /** Categories offered in the source form (the first ones by title) */
    choices: KnowledgeCategory[];
    sources: Page<KnowledgeSourceSummary>;
    sort: string;
    ministries: { id: string; name: string }[];
}) {
    const t = useTranslations("Knowledge");
    const router = useRouter();
    const request = useApiRequest();
    const root = `/api/v1/churches/${churchId}/assistant/knowledge/`;
    const [shown, setShown] = useState(categories);
    const [received, setReceived] = useState(categories);
    // A refresh after a change brings the first page again.
    if (received !== categories) {
        setReceived(categories);
        setShown(categories);
    }
    const [loading, setLoading] = useState(false);
    const [category, setCategory] = useState<KnowledgeCategory | "new">();
    const [source, setSource] = useState<KnowledgeSourceSummary | "new">();
    const sourceDialog = useFormDialog();
    const [remove, setRemove] = useState<Item>();
    const pathname = usePathname();
    const removable = (categoryId: string) => administrator || modes[categoryId] === "direct";
    /** A live source changes only with publishing rights: an editor who needs approval would take it down. */
    const editable = (source: KnowledgeSourceSummary) => removable(source.categoryId) || !source.published || source.approval === "pending";

    async function act(source: KnowledgeSourceSummary, action: "approve" | "refresh") {
        const result = await request(`${root}sources/${source.id}/${action}`, {
            method: "POST",
            ...(action === "approve" && { version: source.updatedAt }),
        });
        if (!result.ok) return void toastFailure(result);
        toast.success(t(action === "approve" ? "approved" : "refreshQueued"));
        // In a transition, so the button works until the rows arrive
        startTransition(() => router.refresh());
    }

    async function categoryPage(page: number) {
        setLoading(true);
        const result = await request<Page<KnowledgeCategory>>(`${root}categories?page=${page}&pageSize=${categoryPageSize}&sort=title:asc`);
        setLoading(false);
        if (result.ok) setShown(result.data);
        else toastFailure(result);
    }
    function openSource(next: KnowledgeSourceSummary | "new") {
        setSource(next);
        sourceDialog.onOpenChange(true);
    }
    function saved() {
        toast.success(t("saved"));
        router.refresh();
    }
    async function confirmRemove(): Promise<ConfirmResult> {
        if (!remove) return { ok: true };
        const result = await request(`${root}${remove.kind}/${remove.item.id}`, {
            method: "DELETE",
            version: remove.item.updatedAt,
        });
        if (!result.ok) return result;
        saved();
        return { ok: true };
    }

    const categoryColumns = useMemo(() => categoryColumnsFor(setCategory, setRemove), []);

    return (
        <Card className="max-w-4xl">
            <CardHeader>
                <CardTitle role="heading" aria-level={2}>
                    {t("title")}
                </CardTitle>
                <CardDescription>{t("description")}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-6">
                {usage && <KnowledgeQuotaStatus usage={usage} />}
                {administrator && (
                    <section aria-labelledby="knowledge-categories" className="flex flex-col gap-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 id="knowledge-categories" className="font-medium">
                                {t("categories")}
                            </h3>
                            <Button variant="outline" onClick={() => setCategory("new")}>
                                {t("newCategory")}
                            </Button>
                        </div>
                        <div aria-busy={loading} className="flex flex-col gap-2">
                            {loading && (
                                <p role="status" className="text-muted-foreground text-sm">
                                    {t("loading")}
                                </p>
                            )}
                            <CallbackDataTable
                                columns={categoryColumns}
                                data={shown.data}
                                pagination={shown.pagination}
                                onPageChange={categoryPage}
                                emptyMessage={t("noCategories")}
                            />
                        </div>
                    </section>
                )}
                {administrator && (
                    <KnowledgeDelegates
                        root={root}
                        churchId={churchId}
                        delegates={delegates}
                        categories={choices}
                        onChanged={() => router.refresh()}
                    />
                )}
                <section aria-labelledby="knowledge-sources" className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 id="knowledge-sources" className="font-medium">
                            {t("sources")}
                        </h3>
                        <div className="flex flex-wrap gap-2">
                            <Link
                                href={approval ? pathname : `${pathname}?approval=pending`}
                                prefetch={false}
                                className={buttonVariants({ variant: approval ? "secondary" : "outline" })}>
                                {t(approval ? "allSources" : "awaitingApprovalOnly")}
                            </Link>
                            <Button variant="outline" onClick={() => router.refresh()}>
                                {t("refresh")}
                            </Button>
                            <Button disabled={!choices.length} onClick={() => openSource("new")}>
                                {t("newSource")}
                            </Button>
                        </div>
                    </div>
                    {!choices.length && <p className="text-muted-foreground text-sm">{t("categoryFirst")}</p>}
                    <SourcesContext
                        value={{
                            editable,
                            approvable: (source) => administrator && source.approval === "pending",
                            removable: (source) => removable(source.categoryId),
                            edit: openSource,
                            act,
                            remove: (item) => setRemove({ kind: "sources", item }),
                        }}>
                        <AddressDataTable
                            columns={sourceColumns}
                            data={sources.data}
                            pagination={sources.pagination}
                            sort={{ value: sort, fields: sourceSortFields }}
                            emptyMessage={t("noSources")}
                        />
                    </SourcesContext>
                </section>
                {administrator && <KnowledgePreview root={root} />}
                {administrator && <KnowledgeHistory root={root} />}
            </CardContent>
            <CategoryDialog
                root={root}
                category={category}
                onClose={() => setCategory(undefined)}
                onSaved={() => {
                    setCategory(undefined);
                    saved();
                }}
            />
            <KnowledgeSourceDialog
                open={sourceDialog.open}
                opening={sourceDialog.opening}
                root={root}
                churchId={churchId}
                source={source}
                choices={choices}
                ministries={ministries}
                onClose={() => sourceDialog.onOpenChange(false)}
                onSaved={() => {
                    sourceDialog.onOpenChange(false);
                    saved();
                }}
            />
            <ConfirmDialog
                open={!!remove}
                onOpenChange={(open) => !open && setRemove(undefined)}
                title={remove?.kind === "categories" ? t("confirmCategory") : t("confirmSource")}
                destructive
                onConfirm={confirmRemove}
            />
        </Card>
    );
}

function CategoryDialog({
    root,
    category,
    onClose,
    onSaved,
}: {
    root: string;
    category: KnowledgeCategory | "new" | undefined;
    onClose: () => void;
    onSaved: () => void;
}) {
    const t = useTranslations("Knowledge");
    const validation = useTranslations("Validation");
    const request = useApiRequest();
    const editing = category && category !== "new" ? category : undefined;
    const form = useForm({ resolver: zodResolver(knowledgeCategoryForm(validation)), values: { title: editing?.title ?? "" } });

    async function submit(values: { title: string }) {
        const result = await request(root + "categories" + (editing ? "/" + editing.id : ""), {
            method: editing ? "PATCH" : "POST",
            version: editing?.updatedAt,
            body: values,
        });
        if (result.ok) onSaved();
        else applyRefusal(form, result);
    }

    return (
        <Dialog open={!!category} onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="sm:max-w-md">
                <form method="post" noValidate onSubmit={form.handleSubmit(submit)} className="grid gap-4">
                    <DialogHeader>
                        <DialogTitle>{t(editing ? "editCategory" : "newCategory")}</DialogTitle>
                    </DialogHeader>
                    <Controller
                        name="title"
                        control={form.control}
                        render={({ field, fieldState }) => (
                            <Field data-invalid={fieldState.invalid}>
                                <FieldLabel htmlFor="knowledge-category-title">{t("category")}</FieldLabel>
                                <Input {...field} id="knowledge-category-title" aria-invalid={fieldState.invalid} />
                                <FieldError errors={[fieldState.error]} />
                            </Field>
                        )}
                    />
                    <ActionFailure failure={failureOf(form)} />
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={onClose}>
                            {t("cancel")}
                        </Button>
                        <Button type="submit" disabled={form.formState.isSubmitting} aria-busy={form.formState.isSubmitting}>
                            {t("saveCategory")}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}

function KnowledgePreview({ root }: { root: string }) {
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
                <Button
                    type="submit"
                    className="justify-self-start"
                    disabled={form.formState.isSubmitting}
                    aria-busy={form.formState.isSubmitting}>
                    {t("ask")}
                </Button>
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
