"use client";
import { createContext, type RefObject, startTransition, use, useId, useOptimistic, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import type { KnowledgeUsage } from "@/features/assistant/schemas";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useApiRequest } from "@/hooks/use-api-request";
import { toastFailure } from "@/components/action-failure";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { AddressDataTable, ClientDataTable, type DataTableColumn, ProseCell } from "@/components/data-table";
import { NavigationLink } from "@/components/layout/link-pending";
import { useAddressWith } from "@/components/pager";
import { useFocusWhenGone } from "@/hooks/use-focus-when-gone";
import { focusableTitle } from "@/lib/focus-section-title";
import { FormDialog, FormDialogFooter, useDialogForm } from "@/components/form-dialog";
import { PendingButton } from "@/components/pending-button";
import { RowVerb } from "@/components/row-verb";
import { PersonSearch } from "./person-search";
import type { ConfirmResult } from "@/hooks/use-confirm";
import type { KnowledgeCategory, KnowledgeDelegate, KnowledgeHistoryEntry, KnowledgePage } from "./knowledge-api";
import { KnowledgeHeader, Moment } from "./knowledge-parts";

const modes = ["direct", "approval"] as const;
type Mode = (typeof modes)[number];

type DelegateActs = {
    /** The titles of the categories, by id */
    titles: Map<string, string>;
    changeMode: (delegate: KnowledgeDelegate, mode: Mode) => Promise<void>;
    withdraw: (delegate: KnowledgeDelegate) => void;
};
/** What the rows need from the section. In a context, not in the columns, because it is new on each render. */
const DelegatesContext = createContext<DelegateActs | null>(null);

function DelegateCategory({ delegate }: { delegate: KnowledgeDelegate }) {
    return <ProseCell>{use(DelegatesContext)!.titles.get(delegate.categoryId)}</ProseCell>;
}

function DelegateMode({ delegate }: { delegate: KnowledgeDelegate }) {
    const t = useTranslations("Knowledge");
    const { changeMode } = use(DelegatesContext)!;
    const [pending, start] = useTransition();
    /** The choice shows at once and goes back if it is refused. Another waits for the new version. */
    const [shown, setShown] = useOptimistic(delegate.mode);
    return (
        <Select
            items={Object.fromEntries(modes.map((mode) => [mode, t(`modes.${mode}`)]))}
            value={shown}
            readOnly={pending}
            onValueChange={(value) => {
                if (!value || value === shown) return;
                start(async () => {
                    setShown(value as Mode);
                    await changeMode(delegate, value as Mode);
                });
            }}>
            <SelectTrigger className="w-full min-w-44" aria-busy={pending} aria-label={t("publishingOf", { name: delegate.name })}>
                <SelectValue />
            </SelectTrigger>
            <SelectContent>
                {modes.map((mode) => (
                    <SelectItem key={mode} value={mode}>
                        {t(`modes.${mode}`)}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    );
}

function WithdrawButton({ delegate }: { delegate: KnowledgeDelegate }) {
    const t = useTranslations("Knowledge");
    const { withdraw } = use(DelegatesContext)!;
    return (
        <Button size="sm" variant="ghost" onClick={() => withdraw(delegate)}>
            <RowVerb of={delegate.name}>{t("withdraw")}</RowVerb>
        </Button>
    );
}

const delegateColumns: DataTableColumn<KnowledgeDelegate>[] = [
    {
        accessorKey: "name",
        header: () => <KnowledgeHeader column="delegate" />,
        cell: ({ row }) => <ProseCell>{row.original.name}</ProseCell>,
    },
    {
        id: "category",
        header: () => <KnowledgeHeader column="category" />,
        cell: ({ row }) => <DelegateCategory delegate={row.original} />,
    },
    {
        accessorKey: "mode",
        header: () => <KnowledgeHeader column="publishing" />,
        cell: ({ row }) => <DelegateMode delegate={row.original} />,
    },
    { id: "actions", header: () => <KnowledgeHeader column="actions" />, cell: ({ row }) => <WithdrawButton delegate={row.original} /> },
];

/** The Persons knowledge categories are delegated to, how each publishes, and a dialog to delegate another. */
export function KnowledgeDelegates({
    root,
    churchId,
    delegates,
    categories,
    onChanged,
}: {
    root: string;
    churchId: string;
    delegates: KnowledgeDelegate[];
    categories: KnowledgeCategory[];
    onChanged: () => void;
}) {
    const t = useTranslations("Knowledge");
    const request = useApiRequest();
    const [adding, setAdding] = useState(false);
    const [withdraw, setWithdraw] = useState<KnowledgeDelegate>();
    const titles = new Map(categories.map((category) => [category.id, category.title]));

    async function changeMode(delegate: KnowledgeDelegate, mode: Mode) {
        const result = await request(`${root}delegates/${delegate.id}`, {
            method: "PATCH",
            version: delegate.updatedAt,
            body: { mode },
        });
        // In a transition, so the choice waits until the rows arrive
        if (result.ok) startTransition(onChanged);
        else toastFailure(result);
    }
    async function confirmWithdraw(): Promise<ConfirmResult> {
        if (!withdraw) return { ok: true };
        const result = await request(`${root}delegates/${withdraw.id}`, {
            method: "DELETE",
            version: withdraw.updatedAt,
        });
        if (!result.ok) return result;
        onChanged();
        return { ok: true };
    }

    return (
        <section aria-labelledby="knowledge-delegates" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id="knowledge-delegates" className="font-medium">
                    {t("delegates")}
                </h3>
                <Button variant="outline" disabled={!categories.length} onClick={() => setAdding(true)}>
                    {t("newDelegate")}
                </Button>
            </div>
            <p className="text-muted-foreground text-sm">{t("delegatesHelp")}</p>
            <DelegatesContext value={{ titles, changeMode, withdraw: setWithdraw }}>
                <ClientDataTable columns={delegateColumns} data={delegates} emptyMessage={t("noDelegates")} />
            </DelegatesContext>
            <FormDialog open={adding} onOpenChange={setAdding} className="sm:max-w-md">
                <DelegateForm
                    root={root}
                    churchId={churchId}
                    categories={categories}
                    onSaved={() => {
                        toast.success(t("saved"));
                        onChanged();
                    }}
                />
            </FormDialog>
            <ConfirmDialog
                open={!!withdraw}
                onOpenChange={(open) => !open && setWithdraw(undefined)}
                title={t("confirmWithdraw", { name: withdraw?.name ?? "" })}
                destructive
                onConfirm={confirmWithdraw}
            />
        </section>
    );
}

function DelegateForm({
    root,
    churchId,
    categories,
    onSaved,
}: {
    root: string;
    churchId: string;
    categories: KnowledgeCategory[];
    onSaved: () => void;
}) {
    const t = useTranslations("Knowledge");
    const request = useApiRequest();
    const id = useId();
    const [first] = useState(categories[0]?.id ?? "");
    const [categoryId, setCategoryId] = useState(first);
    const [person, setPerson] = useState<{ id: string; name: string }>();
    const [mode, setMode] = useState<Mode>("approval");
    const [missing, setMissing] = useState(false);
    const [saving, setSaving] = useState(false);
    const [failure, setFailure] = useState<{ error: string; code?: string }>();
    const { close } = useDialogForm({ dirty: !!person || categoryId !== first || mode !== "approval", saving });

    async function submit(event: React.FormEvent) {
        event.preventDefault();
        if (!person || !categoryId) {
            setMissing(true);
            return document.getElementById(`${id}-person`)?.focus();
        }
        setFailure(undefined);
        setSaving(true);
        const result = await request(`${root}delegates`, {
            method: "POST",
            body: { categoryId, personId: person.id, mode },
        });
        setSaving(false);
        if (!result.ok) return setFailure(result);
        close();
        onSaved();
    }

    return (
        <form method="post" noValidate onSubmit={submit} className="grid gap-4">
            <DialogHeader>
                <DialogTitle>{t("newDelegate")}</DialogTitle>
            </DialogHeader>
            <Field>
                <FieldLabel htmlFor={`${id}-category`}>{t("category")}</FieldLabel>
                <Select
                    items={Object.fromEntries(categories.map((category) => [category.id, category.title]))}
                    value={categoryId || null}
                    onValueChange={(value) => setCategoryId(value ?? "")}>
                    <SelectTrigger id={`${id}-category`} className="w-full">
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
            </Field>
            <Field data-invalid={missing && !person}>
                <FieldLabel htmlFor={`${id}-person`}>{t("delegate")}</FieldLabel>
                <PersonSearch id={`${id}-person`} churchId={churchId} onChoose={setPerson} />
                {person ? (
                    <Badge variant="secondary" className="justify-self-start">
                        {person.name}
                    </Badge>
                ) : (
                    missing && (
                        <p role="alert" className="text-destructive text-sm">
                            {t("delegateRequired")}
                        </p>
                    )
                )}
            </Field>
            <Field>
                <FieldLabel htmlFor={`${id}-mode`}>{t("publishing")}</FieldLabel>
                <Select
                    items={Object.fromEntries(modes.map((value) => [value, t(`modes.${value}`)]))}
                    value={mode}
                    onValueChange={(value) => value && setMode(value as Mode)}>
                    <SelectTrigger id={`${id}-mode`} className="w-full">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {modes.map((value) => (
                            <SelectItem key={value} value={value}>
                                {t(`modes.${value}`)}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </Field>
            <FormDialogFooter submitLabel={t("saveDelegate")} failure={failure} />
        </form>
    );
}

function HistoryAction({ action }: { action: string }) {
    const t = useTranslations("Knowledge");
    const key = `actionsHistory.${action.replace(".", "_")}` as Parameters<typeof t>[0];
    return t.has(key) ? t(key) : action;
}

function HistoryUser({ user }: { user: KnowledgeHistoryEntry["user"] }) {
    const t = useTranslations("Knowledge");
    return user ? (user.name ?? t("removedPerson")) : t("system");
}

const historyColumns: DataTableColumn<KnowledgeHistoryEntry>[] = [
    {
        accessorKey: "createdAt",
        header: () => <KnowledgeHeader column="when" />,
        cell: ({ row }) => <Moment value={row.original.createdAt} />,
    },
    {
        accessorKey: "action",
        header: () => <KnowledgeHeader column="change" />,
        cell: ({ row }) => <HistoryAction action={row.original.action} />,
    },
    { id: "user", header: () => <KnowledgeHeader column="by" />, cell: ({ row }) => <HistoryUser user={row.original.user} /> },
];

/** Opens the history, and goes away with it: the focus goes to its title. */
function ShowHistory({ title }: { title: RefObject<HTMLElement | null> }) {
    const t = useTranslations("Knowledge");
    const addressWith = useAddressWith();
    const link = useRef<HTMLAnchorElement>(null);
    useFocusWhenGone(link, () => focusableTitle(title.current));
    return (
        <NavigationLink
            ref={link}
            href={addressWith({ historyPage: "1" })}
            replace
            scroll={false}
            prefetch={false}
            className={buttonVariants({ variant: "outline" })}>
            {t("showHistory")}
        </NavigationLink>
    );
}

/** The change history of the Church's knowledge, page by page in the address, read once it is asked for. */
export function KnowledgeHistory({ page }: { page?: KnowledgePage<KnowledgeHistoryEntry> }) {
    const t = useTranslations("Knowledge");
    const router = useRouter();
    const title = useRef<HTMLHeadingElement>(null);
    const [refreshing, refresh] = useTransition();

    return (
        <section aria-labelledby="knowledge-history" className="flex flex-col gap-3 border-t pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 ref={title} id="knowledge-history" className="font-medium">
                    {t("history")}
                </h3>
                {page ? (
                    <PendingButton variant="outline" onClick={() => refresh(() => router.refresh())} pending={refreshing}>
                        {t("refreshHistory")}
                    </PendingButton>
                ) : (
                    <ShowHistory title={title} />
                )}
            </div>
            {page && (
                <AddressDataTable
                    columns={historyColumns}
                    data={page.data}
                    pagination={page.pagination}
                    param="historyPage"
                    startsAt="knowledge-history"
                    keepsFirst
                    emptyMessage={t("noHistory")}
                />
            )}
        </section>
    );
}

/** The Church's knowledge against the Instance's quotas, warning from 80% of a limit. */
export function KnowledgeQuotaStatus({ usage }: { usage: KnowledgeUsage }) {
    const t = useTranslations("Knowledge");
    const format = useFormatter();
    const { quota } = usage;
    const megabytes = (bytes: number) => format.number(bytes / 1024 / 1024, { maximumFractionDigits: 1 });
    const lines = [
        {
            used: usage.documents,
            limit: quota.documents,
            text: t("quotaDocuments", { used: usage.documents, limit: quota.documents ?? 0 }),
        },
        {
            used: usage.storedBytes / 1024 / 1024,
            limit: quota.totalMegabytes,
            text: t("quotaStorage", { used: megabytes(usage.storedBytes), limit: format.number(quota.totalMegabytes ?? 0) }),
        },
        {
            used: usage.embeddingTokens,
            limit: quota.embeddingTokens,
            text: t("quotaEmbeddings", { used: format.number(usage.embeddingTokens), limit: format.number(quota.embeddingTokens ?? 0) }),
        },
    ].filter((line) => line.limit !== null);
    if (!lines.length && quota.fileMegabytes === null) return null;
    return (
        <section aria-labelledby="knowledge-quota" className="flex flex-col gap-1 text-base">
            <h3 id="knowledge-quota" className="font-medium">
                {t("quota")}
            </h3>
            <ul className="flex flex-col gap-1">
                {lines.map((line) => {
                    const warning = line.used >= 0.8 * line.limit!;
                    return (
                        <li key={line.text} className={warning ? "font-medium" : undefined}>
                            {line.text}{" "}
                            {warning && <Badge variant="outline">{t(line.used >= line.limit! ? "quotaReached" : "quotaNear")}</Badge>}
                        </li>
                    );
                })}
                {quota.fileMegabytes !== null && <li>{t("quotaFile", { limit: format.number(quota.fileMegabytes) })}</li>}
            </ul>
        </section>
    );
}
