"use client";

import { createContext, startTransition, use, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { AddressDataTable, type DataTableColumn, ProseCell } from "@/components/data-table";
import { NavigationLink } from "@/components/layout/link-pending";
import { useAddressWith } from "@/components/pager";
import { PendingButton } from "@/components/pending-button";
import { RowVerb } from "@/components/row-verb";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { useApiRequest } from "@/hooks/use-api-request";
import type { ConfirmResult } from "@/hooks/use-confirm";
import { useFocusWhenGone } from "@/hooks/use-focus-when-gone";
import { type KnowledgeCategory, type KnowledgePage, knowledgeRoot, type KnowledgeSourceSummary, type Named } from "./knowledge-api";
import { KnowledgeHeader, Moment } from "./knowledge-parts";
import { KnowledgeSourceDialog, preloadSourceForm } from "./knowledge-source-dialog";

const sortFields = ["title", "status", "priority", "updatedAt"] as const;

/** What the person of a screen may do to each source; the service checks it again. */
export type SourceRights = Record<"editable" | "approvable" | "removable", (source: KnowledgeSourceSummary) => boolean>;

export type KnowledgeSourcesProps = {
    churchId: string;
    /** The first hundred categories by title, or those delegated to an editor: offered in the source's form */
    categories: KnowledgeCategory[];
    sources: KnowledgePage<KnowledgeSourceSummary>;
    sort: string;
    /** The list shows only the changes awaiting approval */
    approval?: "pending";
    ministries: Named[];
};

type SourceActs = SourceRights & {
    edit: (source: KnowledgeSourceSummary) => void;
    act: (source: KnowledgeSourceSummary, action: "approve" | "refresh") => Promise<void>;
    remove: (source: KnowledgeSourceSummary) => void;
};
/** What the rows need from the list. In a context, not in the columns, because it is new on each render. */
const SourcesContext = createContext<SourceActs | null>(null);

type SourceProps = { source: KnowledgeSourceSummary };

function SourceTitle({ source }: SourceProps) {
    const t = useTranslations("Knowledge");
    return (
        <ProseCell className="flex flex-wrap items-center gap-1">
            {source.title}
            {source.file && <Badge variant="outline">{t("document")}</Badge>}
            {source.url && <Badge variant="outline">{t("webPage")}</Badge>}
            {source.approval === "pending" && <Badge variant="secondary">{t("awaitingApproval")}</Badge>}
        </ProseCell>
    );
}

function SourceStatus({ source }: SourceProps) {
    const t = useTranslations("Knowledge");
    const format = useFormatter();
    return (
        <ProseCell className="flex flex-col gap-1">
            <span>{t(source.status)}</span>
            <span className="text-muted-foreground text-sm">
                {t(source.published ? "published" : "draft")} · {t(source.visibility)}
            </span>
            {source.fetchError && <span className="text-destructive text-sm">{t(`fetchErrors.${source.fetchError}`)}</span>}
            {source.url && source.fetchedAt && (
                <span className="text-muted-foreground text-sm">
                    {t("readAt", {
                        date: format.dateTime(new Date(source.fetchedAt), "tableTime"),
                    })}
                </span>
            )}
        </ProseCell>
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
            <RowVerb of={source.title}>{t(action === "approve" ? "approve" : "refreshPage")}</RowVerb>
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
                <Button size="sm" variant="outline" onClick={() => edit(source)} {...preloadSourceForm}>
                    <RowVerb of={source.title}>{t("edit")}</RowVerb>
                </Button>
            )}
            {approvable(source) && <SourceAct source={source} action="approve" next={first} />}
            {source.url && <SourceAct source={source} action="refresh" next={first} />}
            {removable(source) && (
                <Button size="sm" variant="ghost" onClick={() => remove(source)}>
                    <RowVerb of={source.title}>{t("remove")}</RowVerb>
                </Button>
            )}
        </div>
    );
}

const columns: DataTableColumn<KnowledgeSourceSummary>[] = [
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
 * The sources of a Church's knowledge, page by page as the service serves them, and what may be done to each. The screen
 * around it says who acts: an administrator (`administrator-knowledge.tsx`) or a delegated editor (`editor-knowledge.tsx`).
 */
export function KnowledgeSources({
    churchId,
    categories,
    sources,
    sort,
    approval,
    ministries,
    rights,
    choosesPeople,
}: KnowledgeSourcesProps & {
    rights: SourceRights;
    /** Whether they may offer a source to specific people: who may list the Church's people */
    choosesPeople: boolean;
}) {
    const t = useTranslations("Knowledge");
    const router = useRouter();
    const addressWith = useAddressWith();
    const request = useApiRequest();
    const root = `${knowledgeRoot(churchId)}sources`;
    /** The source on the form, or a new one */
    const [edited, setEdited] = useState<string>();
    const [editing, setEditing] = useState(false);
    const [removed, setRemoved] = useState<KnowledgeSourceSummary>();

    async function act(source: KnowledgeSourceSummary, action: "approve" | "refresh") {
        const result = await request(`${root}/${source.id}/${action}`, {
            method: "POST",
            ...(action === "approve" && { version: source.updatedAt }),
        });
        if (!result.ok) return void toastFailure(result);
        toast.success(t(action === "approve" ? "approved" : "refreshQueued"));
        // In a transition, so the button works until the rows arrive
        startTransition(() => router.refresh());
    }
    function open(id?: string) {
        setEdited(id);
        setEditing(true);
    }
    function saved() {
        toast.success(t("saved"));
        router.refresh();
    }
    async function confirmRemove(): Promise<ConfirmResult> {
        if (!removed) return { ok: true };
        const result = await request(`${root}/${removed.id}`, { method: "DELETE", version: removed.updatedAt });
        if (!result.ok) return result;
        saved();
        return { ok: true };
    }

    return (
        <section aria-labelledby="knowledge-sources" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id="knowledge-sources" className="font-medium">
                    {t("sources")}
                </h3>
                <div className="flex flex-wrap gap-2">
                    <NavigationLink
                        href={addressWith({ approval: approval ? null : "pending", page: null })}
                        replace
                        scroll={false}
                        prefetch={false}
                        className={buttonVariants({ variant: approval ? "secondary" : "outline" })}>
                        {t(approval ? "allSources" : "awaitingApprovalOnly")}
                    </NavigationLink>
                    <Button variant="outline" onClick={() => router.refresh()}>
                        {t("refresh")}
                    </Button>
                    <Button disabled={!categories.length} onClick={() => open()} {...preloadSourceForm}>
                        {t("newSource")}
                    </Button>
                </div>
            </div>
            {!categories.length && <p className="text-muted-foreground text-sm">{t("categoryFirst")}</p>}
            <SourcesContext value={{ ...rights, edit: ({ id }) => open(id), act, remove: setRemoved }}>
                <AddressDataTable
                    columns={columns}
                    data={sources.data}
                    pagination={sources.pagination}
                    startsAt="knowledge-sources"
                    sort={{ value: sort, fields: sortFields }}
                    emptyMessage={t("noSources")}
                />
            </SourcesContext>
            <KnowledgeSourceDialog
                open={editing}
                onOpenChange={setEditing}
                sourceId={edited}
                churchId={churchId}
                categories={categories}
                ministries={ministries}
                choosesPeople={choosesPeople}
                onSaved={saved}
            />
            <ConfirmDialog
                open={!!removed}
                onOpenChange={(open) => !open && setRemoved(undefined)}
                title={t("confirmSource")}
                destructive
                onConfirm={confirmRemove}
            />
        </section>
    );
}
