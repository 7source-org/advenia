"use client";
import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import type { z } from "zod";
import { knowledgeCategoryForm, knowledgePreviewForm, type knowledgeAnswerView, type KnowledgeUsage } from "@/features/assistant/schemas";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useFormDialog } from "@/hooks/use-form-dialog";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { KnowledgeSourceDialog } from "./knowledge-source-dialog";
import type { ConfirmResult } from "@/hooks/use-confirm";
import {
    ifMatch,
    knowledgeRequest,
    useRefusal,
    useRefusalText,
    type KnowledgeCategory,
    type KnowledgeSourceSummary,
} from "./knowledge-api";
import { KnowledgeDelegates, KnowledgeHistory, KnowledgeQuotaStatus, type KnowledgeDelegate } from "./knowledge-governance";

type Answer = z.infer<typeof knowledgeAnswerView>;
type Page<T> = { data: T[]; pagination: { page: number; pageSize: number; total: number } };
type Item = { kind: "categories"; item: KnowledgeCategory } | { kind: "sources"; item: KnowledgeSourceSummary };

export const sourceSortFields = ["title", "status", "priority", "updatedAt"] as const;
const categoryPageSize = 10;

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
    const format = useFormatter();
    const router = useRouter();
    const refuse = useRefusal();
    const refusalText = useRefusalText();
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
        const result = await knowledgeRequest(`${root}sources/${source.id}/${action}`, {
            method: "POST",
            headers: action === "approve" ? ifMatch(source.updatedAt) : {},
        });
        if (!result.ok) return refuse(result.code);
        toast.success(t(action === "approve" ? "approved" : "refreshQueued"));
        router.refresh();
    }

    async function categoryPage(page: number) {
        setLoading(true);
        const result = await knowledgeRequest<Page<KnowledgeCategory>>(
            `${root}categories?page=${page}&pageSize=${categoryPageSize}&sort=title:asc`,
        );
        setLoading(false);
        if (result.ok) setShown(result.body);
        else refuse(result.code);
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
        const result = await knowledgeRequest(`${root}${remove.kind}/${remove.item.id}`, {
            method: "DELETE",
            headers: ifMatch(remove.item.updatedAt),
        });
        if (!result.ok) return { ok: false, error: refusalText(result.code) };
        saved();
        return { ok: true };
    }

    const categoryColumns: DataTableColumn<KnowledgeCategory>[] = [
        { accessorKey: "title", header: t("category") },
        {
            id: "actions",
            header: t("actions"),
            cell: ({ row }) => (
                <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" onClick={() => setCategory(row.original)}>
                        {t("edit", { title: row.original.title })}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setRemove({ kind: "categories", item: row.original })}>
                        {t("remove", { title: row.original.title })}
                    </Button>
                </div>
            ),
        },
    ];
    const sourceColumns: DataTableColumn<KnowledgeSourceSummary>[] = [
        {
            accessorKey: "title",
            header: t("source"),
            cell: ({ row }) => (
                <span className="flex flex-wrap items-center gap-1 break-words">
                    {row.original.title}
                    {row.original.file && <Badge variant="outline">{t("document")}</Badge>}
                    {row.original.url && <Badge variant="outline">{t("webPage")}</Badge>}
                    {row.original.approval === "pending" && <Badge variant="secondary">{t("awaitingApproval")}</Badge>}
                </span>
            ),
        },
        {
            accessorKey: "status",
            header: t("status"),
            cell: ({ row }) => (
                <div className="flex flex-col gap-1">
                    <span>{t(row.original.status)}</span>
                    <span className="text-muted-foreground text-xs">
                        {t(row.original.published ? "published" : "draft")} · {t(row.original.visibility)}
                    </span>
                    {row.original.fetchError && (
                        <span className="text-destructive text-xs">{t(`fetchErrors.${row.original.fetchError}`)}</span>
                    )}
                    {row.original.url && row.original.fetchedAt && (
                        <span className="text-muted-foreground text-xs">
                            {t("readAt", {
                                date: format.dateTime(new Date(row.original.fetchedAt), { dateStyle: "medium", timeStyle: "short" }),
                            })}
                        </span>
                    )}
                </div>
            ),
        },
        { accessorKey: "priority", header: t("priorityColumn") },
        {
            accessorKey: "updatedAt",
            header: t("updated"),
            cell: ({ row }) => format.dateTime(new Date(row.original.updatedAt), { dateStyle: "medium", timeStyle: "short" }),
        },
        {
            id: "actions",
            header: t("actions"),
            cell: ({ row }) => (
                <div className="flex flex-wrap gap-2">
                    {editable(row.original) && (
                        <Button size="sm" variant="outline" onClick={() => openSource(row.original)}>
                            {t("edit", { title: row.original.title })}
                        </Button>
                    )}
                    {administrator && row.original.approval === "pending" && (
                        <Button size="sm" onClick={() => act(row.original, "approve")}>
                            {t("approve", { title: row.original.title })}
                        </Button>
                    )}
                    {row.original.url && (
                        <Button size="sm" variant="outline" onClick={() => act(row.original, "refresh")}>
                            {t("refreshPage", { title: row.original.title })}
                        </Button>
                    )}
                    {removable(row.original.categoryId) && (
                        <Button size="sm" variant="ghost" onClick={() => setRemove({ kind: "sources", item: row.original })}>
                            {t("remove", { title: row.original.title })}
                        </Button>
                    )}
                </div>
            ),
        },
    ];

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
                            <DataTable
                                columns={categoryColumns}
                                data={shown.data}
                                serverPagination={shown.pagination}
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
                    <DataTable
                        columns={sourceColumns}
                        data={sources.data}
                        serverPagination={sources.pagination}
                        serverSort={{ value: sort, fields: sourceSortFields }}
                        emptyMessage={t("noSources")}
                    />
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
    const refuse = useRefusal();
    const editing = category && category !== "new" ? category : undefined;
    const form = useForm({ resolver: zodResolver(knowledgeCategoryForm(validation)), values: { title: editing?.title ?? "" } });

    async function submit(values: { title: string }) {
        const result = await knowledgeRequest(root + "categories" + (editing ? "/" + editing.id : ""), {
            method: editing ? "PATCH" : "POST",
            headers: editing ? ifMatch(editing.updatedAt) : {},
            body: JSON.stringify(values),
        });
        if (result.ok) onSaved();
        else refuse(result.code);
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
    const refuse = useRefusal();
    const [answer, setAnswer] = useState<Answer>();
    const form = useForm({ resolver: zodResolver(knowledgePreviewForm(validation)), defaultValues: { question: "", drafts: true } });

    async function ask(values: { question: string; drafts: boolean }) {
        setAnswer(undefined);
        const result = await knowledgeRequest<Answer>(root + "preview", {
            method: "POST",
            headers: { "Accept-Language": locale },
            body: JSON.stringify(values),
        });
        if (result.ok) setAnswer(result.body);
        else refuse(result.code);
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
