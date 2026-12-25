"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { CallbackDataTable, type DataTableColumn, ProseCell } from "@/components/data-table";
import { FormDialog, FormDialogFooter, useDialogForm } from "@/components/form-dialog";
import { RowVerb } from "@/components/row-verb";
import { Button } from "@/components/ui/button";
import { DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { knowledgeCategoryForm, type KnowledgeUsage } from "@/features/assistant/schemas";
import { useApiRequest } from "@/hooks/use-api-request";
import type { ConfirmResult } from "@/hooks/use-confirm";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { type KnowledgeCategory, type KnowledgeDelegate, type KnowledgePage, knowledgeRoot } from "./knowledge-api";
import { KnowledgeDelegates, KnowledgeHistory, KnowledgeQuotaStatus } from "./knowledge-governance";
import { KnowledgeCard, KnowledgeHeader } from "./knowledge-parts";
import { KnowledgePreview } from "./knowledge-preview";
import { KnowledgeSources, type KnowledgeSourcesProps, type SourceRights } from "./knowledge-sources";

const categoryPageSize = 10;

export type AdministratorKnowledgeProps = KnowledgeSourcesProps & {
    /** All the categories of the Church, of which `categories` are the first */
    categoryTotal: number;
    delegates: KnowledgeDelegate[];
    usage: KnowledgeUsage;
};

/** An administrator acts on every source and approves what waits for it. */
const rights: SourceRights = {
    editable: () => true,
    approvable: (source) => source.approval === "pending",
    removable: () => true,
};

/**
 * A Church's knowledge for its administrators: the categories and who edits them, the sources, a test of a question before
 * publishing, the changes made and the quotas.
 */
export function AdministratorKnowledge({ categoryTotal, delegates, usage, ...sources }: AdministratorKnowledgeProps) {
    const router = useRouter();
    const root = knowledgeRoot(sources.churchId);
    return (
        <KnowledgeCard>
            <KnowledgeQuotaStatus usage={usage} />
            <KnowledgeCategories root={root} categories={sources.categories} total={categoryTotal} />
            <KnowledgeDelegates
                root={root}
                churchId={sources.churchId}
                delegates={delegates}
                categories={sources.categories}
                onChanged={() => router.refresh()}
            />
            <KnowledgeSources {...sources} rights={rights} choosesPeople />
            <KnowledgePreview root={root} />
            <KnowledgeHistory root={root} />
        </KnowledgeCard>
    );
}

type CategoryAct = (category: KnowledgeCategory) => void;

function CategoryActions({ category, edit, remove }: { category: KnowledgeCategory; edit: CategoryAct; remove: CategoryAct }) {
    const t = useTranslations("Knowledge");
    return (
        <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => edit(category)}>
                <RowVerb of={category.title}>{t("edit")}</RowVerb>
            </Button>
            <Button size="sm" variant="ghost" onClick={() => remove(category)}>
                <RowVerb of={category.title}>{t("remove")}</RowVerb>
            </Button>
        </div>
    );
}

const columnsFor = (edit: CategoryAct, remove: CategoryAct): DataTableColumn<KnowledgeCategory>[] => [
    {
        accessorKey: "title",
        header: () => <KnowledgeHeader column="category" />,
        cell: ({ row }) => <ProseCell>{row.original.title}</ProseCell>,
    },
    {
        id: "actions",
        header: () => <KnowledgeHeader column="actions" />,
        cell: ({ row }) => <CategoryActions category={row.original} edit={edit} remove={remove} />,
    },
];

/** The categories, whose first page is the first of those the page brings; the others are read as they are asked for. */
function KnowledgeCategories({ root, categories, total }: { root: string; categories: KnowledgeCategory[]; total: number }) {
    const t = useTranslations("Knowledge");
    const router = useRouter();
    const request = useApiRequest();
    const firstPage = useMemo(
        () => ({ data: categories.slice(0, categoryPageSize), pagination: { page: 1, pageSize: categoryPageSize, total } }),
        [categories, total],
    );
    /** Another page, until the page is read again after a change: then the first one shows */
    const [opened, setOpened] = useState<{ after: KnowledgeCategory[]; page: KnowledgePage<KnowledgeCategory> }>();
    const shown = opened?.after === categories ? opened.page : firstPage;
    const [category, setCategory] = useState<KnowledgeCategory>();
    const [editing, setEditing] = useState(false);
    const [removed, setRemoved] = useState<KnowledgeCategory>();
    const columns = useMemo(() => {
        const edit = (next: KnowledgeCategory) => {
            setCategory(next);
            setEditing(true);
        };
        return columnsFor(edit, setRemoved);
    }, []);

    async function open(page: number) {
        const result = await request<KnowledgePage<KnowledgeCategory>>(
            `${root}categories?page=${page}&pageSize=${categoryPageSize}&sort=title:asc`,
        );
        if (result.ok) setOpened({ after: categories, page: result.data });
        else toastFailure(result);
    }
    function saved() {
        toast.success(t("saved"));
        router.refresh();
    }
    async function confirmRemove(): Promise<ConfirmResult> {
        if (!removed) return { ok: true };
        const result = await request(`${root}categories/${removed.id}`, { method: "DELETE", version: removed.updatedAt });
        if (!result.ok) return result;
        saved();
        return { ok: true };
    }

    return (
        <section aria-labelledby="knowledge-categories" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id="knowledge-categories" className="font-medium">
                    {t("categories")}
                </h3>
                <Button
                    variant="outline"
                    onClick={() => {
                        setCategory(undefined);
                        setEditing(true);
                    }}>
                    {t("newCategory")}
                </Button>
            </div>
            <CallbackDataTable
                columns={columns}
                data={shown.data}
                pagination={shown.pagination}
                onPageChange={open}
                emptyMessage={t("noCategories")}
            />
            <FormDialog open={editing} onOpenChange={setEditing} className="sm:max-w-md">
                {/* From the page, so that "Load the current version" finds the newest */}
                <CategoryForm
                    root={root}
                    category={category && (categories.find(({ id }) => id === category.id) ?? category)}
                    onSaved={saved}
                />
            </FormDialog>
            <ConfirmDialog
                open={!!removed}
                onOpenChange={(open) => !open && setRemoved(undefined)}
                title={t("confirmCategory")}
                destructive
                onConfirm={confirmRemove}
            />
        </section>
    );
}

function CategoryForm({ root, category, onSaved }: { root: string; category: KnowledgeCategory | undefined; onSaved: () => void }) {
    const t = useTranslations("Knowledge");
    const validation = useTranslations("Validation");
    const request = useApiRequest();
    const [record] = useState(category);
    const form = useForm({
        resolver: zodResolver(knowledgeCategoryForm(validation)),
        defaultValues: { title: record?.title ?? "" },
    });
    const { close } = useDialogForm({ dirty: form.formState.isDirty, saving: form.formState.isSubmitting });

    async function submit(values: { title: string }) {
        const result = await request(`${root}categories${record ? `/${record.id}` : ""}`, {
            method: record ? "PATCH" : "POST",
            version: record?.updatedAt,
            body: values,
        });
        if (!result.ok) return applyRefusal(form, result);
        close();
        onSaved();
    }

    return (
        <form method="post" noValidate onSubmit={form.handleSubmit(submit)} className="grid gap-4">
            <DialogHeader>
                <DialogTitle>{t(record ? "editCategory" : "newCategory")}</DialogTitle>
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
            <FormDialogFooter submitLabel={t("saveCategory")} failure={failureOf(form)} />
        </form>
    );
}
