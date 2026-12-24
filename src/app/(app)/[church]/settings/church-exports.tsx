"use client";

import { DownloadIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { createContext, use, useState } from "react";
import { toastFailure } from "@/components/action-failure";
import { CallbackDataTable, type DataTableColumn } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import type { AuditActor } from "@/features/audit/schemas";
import type { ChurchExport, ChurchExportContents, ListedChurchExport } from "@/features/church-transfer/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import type { Paginated } from "@/lib/api/pagination";
import { ChurchExportWizard, churchExportFileUrl } from "./church-export-wizard";
import { listChurchExportsAction } from "./export-actions";

/** Until a download just started is in the audit log, which the list reads. */
const RELOAD_DELAY_MS = 1500;

type ChurchExportsProps = {
    churchId: string;
    contents: ChurchExportContents;
    /** The export the URL names */
    followed: ChurchExport | null;
    /** The first page of the Church's exports */
    initial: Paginated<ListedChurchExport>;
};

/** What a row's download needs from the list. In a context, not in the columns, because `onDownload` is new on each render. */
const DownloadContext = createContext<{ churchId: string; onDownload: () => void } | null>(null);

const columns: DataTableColumn<ListedChurchExport>[] = [
    { id: "requested", header: () => <Header column="requested" />, cell: ({ row: { original } }) => <Requested entry={original} /> },
    { id: "status", header: () => <Header column="status" />, cell: ({ row: { original } }) => <State entry={original} /> },
    { id: "downloads", header: () => <Header column="downloads" />, cell: ({ row: { original } }) => <Downloads entry={original} /> },
    {
        id: "file",
        header: () => <Header column="file" />,
        cell: ({ row: { original } }) => original.status === "ready" && <DownloadLink entry={original} />,
    },
];

/** The Export tab: the wizard and, below it, every export of the Church, kept up to date with what the wizard does. */
export function ChurchExports({ churchId, contents, followed, initial }: ChurchExportsProps) {
    const t = useTranslations("ChurchExport.list");
    const call = useServerAction();
    const [exports, setExports] = useState(initial);
    const [read, setRead] = useState(initial);
    // The page was read again: its first page of exports is the newest, unless another one is open
    if (read !== initial) {
        setRead(initial);
        if (exports.pagination.page === initial.pagination.page) setExports(initial);
    }

    async function load(page: number) {
        const result = await call(listChurchExportsAction, churchId, page);
        if (result.ok) setExports(result.data);
        else toastFailure(result);
    }
    const reloadSoon = () => void setTimeout(() => void load(exports.pagination.page), RELOAD_DELAY_MS);

    return (
        <div className="space-y-6">
            <ChurchExportWizard churchId={churchId} contents={contents} initial={followed} onActivity={reloadSoon} />
            <section className="space-y-3" aria-labelledby="church-exports-title">
                <div className="space-y-1">
                    <h2 id="church-exports-title" className="text-lg font-semibold">
                        {t("title")}
                    </h2>
                    <p className="text-muted-foreground text-sm">{t("description")}</p>
                </div>
                <DownloadContext value={{ churchId, onDownload: reloadSoon }}>
                    <CallbackDataTable
                        columns={columns}
                        data={exports.data}
                        pagination={exports.pagination}
                        onPageChange={load}
                        emptyMessage={t("empty")}
                    />
                </DownloadContext>
            </section>
        </div>
    );
}

function Header({ column }: { column: "requested" | "status" | "downloads" | "file" }) {
    const t = useTranslations("ChurchExport.list");
    return t(column);
}

type EntryProps = { entry: ListedChurchExport };

function Who({ person }: { person: AuditActor }) {
    const t = useTranslations("AuditLog");
    return person.name ? <span>{person.name}</span> : <span className="text-muted-foreground">{t("removedPerson")}</span>;
}

function When({ value }: { value: Date }) {
    const format = useFormatter();
    return <span className="text-muted-foreground text-xs whitespace-nowrap">{format.dateTime(value, "tableTime")}</span>;
}

function Requested({ entry }: EntryProps) {
    return (
        <div className="flex flex-col">
            <Who person={entry.requestedBy} />
            <When value={entry.createdAt} />
        </div>
    );
}

function State({ entry: { status, expiresAt, failureCode } }: EntryProps) {
    const t = useTranslations("ChurchExport.list");
    const tErrors = useTranslations("Errors.codes");
    const format = useFormatter();
    const until = expiresAt && format.dateTime(expiresAt, "tableTime");
    return (
        <div className="flex flex-col items-start gap-1">
            <Badge variant={status === "ready" ? "default" : "outline"}>{t(`states.${status}`)}</Badge>
            {until && (status === "ready" || status === "expired") && (
                <span className="text-muted-foreground text-xs">{t(status === "ready" ? "until" : "expiredOn", { date: until })}</span>
            )}
            {failureCode && <span className="text-muted-foreground text-xs whitespace-normal">{tErrors(failureCode)}</span>}
        </div>
    );
}

function Downloads({ entry: { downloads } }: EntryProps) {
    const t = useTranslations("ChurchExport.list");
    if (downloads.length === 0) return <span className="text-muted-foreground">{t("never")}</span>;
    return (
        <ul className="space-y-1">
            {downloads.map(({ by, at }) => (
                <li key={`${by.id}:${at.getTime()}`} className="flex flex-col">
                    <Who person={by} />
                    <When value={at} />
                </li>
            ))}
        </ul>
    );
}

function DownloadLink({ entry }: EntryProps) {
    const { churchId, onDownload } = use(DownloadContext)!;
    const t = useTranslations("ChurchExport.list");
    const format = useFormatter();
    return (
        <a
            href={churchExportFileUrl(churchId, entry.id)}
            download
            onClick={onDownload}
            aria-label={t("downloadOf", { date: format.dateTime(entry.createdAt, "tableTime") })}
            className={buttonVariants({ variant: "outline", size: "sm" })}>
            <DownloadIcon aria-hidden />
            {t("download")}
        </a>
    );
}
