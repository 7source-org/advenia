"use client";

import { DownloadIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { createContext, use, useEffect, useRef, useState } from "react";
import { CallbackDataTable, type DataTableColumn } from "@/components/data-table";
import { LoadFailed } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import type { AuditActor } from "@/features/audit/schemas";
import type { ChurchExport, ChurchExportContents, ListedChurchExport } from "@/features/church-transfer/schemas";
import { ReadError, usePrivateRead } from "@/hooks/use-private-read";
import type { Paginated } from "@/lib/api/pagination";
import { ChurchExportWizard, churchExportFileUrl } from "./church-export-wizard";

/** Until a download just started is in the audit log, which the list reads. */
const RELOAD_DELAY_MS = 1500;

type ExportRow = Omit<ListedChurchExport, "createdAt" | "expiresAt" | "downloads"> & {
    createdAt: Date | string;
    expiresAt: Date | string | null;
    downloads: { by: AuditActor; at: Date | string }[];
};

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

const columns: DataTableColumn<ExportRow>[] = [
    { id: "requested", header: () => <Header column="requested" />, cell: ({ row: { original } }) => <Requested entry={original} /> },
    { id: "status", header: () => <Header column="status" />, cell: ({ row: { original } }) => <State entry={original} /> },
    { id: "downloads", header: () => <Header column="downloads" />, cell: ({ row: { original } }) => <Downloads entry={original} /> },
    {
        id: "file",
        header: () => <Header column="file" />,
        cell: ({ row: { original } }) => original.status === "ready" && <DownloadLink entry={original} />,
    },
];

/** The Export tab: the wizard and, below it, every export of the Church, kept up to date through SWR. */
export function ChurchExports({ churchId, contents, followed, initial }: ChurchExportsProps) {
    const t = useTranslations("ChurchExport.list");
    const tErrors = useTranslations("Errors");
    const tCodes = useTranslations("Errors.codes");
    const [page, setPage] = useState(initial.pagination.page);
    const [stale, setStale] = useState(false);
    const [lastShown, setLastShown] = useState<Paginated<ExportRow>>(initial);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const pendingPage = useRef<{ page: number; resolve: () => void } | null>(null);
    useEffect(
        () => () => {
            clearTimeout(timer.current);
            pendingPage.current?.resolve();
            pendingPage.current = null;
        },
        [],
    );

    const path = `/api/v1/churches/${churchId}/exports?page=${page}`;
    const { data, error, isLoading, refresh } = usePrivateRead<Paginated<ExportRow>>({ churchId }, path, {
        enabled: page !== initial.pagination.page || stale,
    });

    const current = data ?? (page === initial.pagination.page && !stale ? initial : undefined);
    if (current && current !== lastShown) setLastShown(current);
    const shown = current ?? lastShown;

    useEffect(() => {
        const pending = pendingPage.current;
        if (!pending || pending.page !== page || isLoading) return;
        if (current !== undefined || error !== undefined) {
            pendingPage.current = null;
            pending.resolve();
        }
    }, [page, isLoading, current, error]);

    function reload() {
        if (stale || page !== initial.pagination.page) void refresh();
        else setStale(true);
    }

    function reloadSoon() {
        clearTimeout(timer.current);
        timer.current = setTimeout(reload, RELOAD_DELAY_MS);
    }

    const failure = error
        ? {
              code: error instanceof ReadError ? error.code : undefined,
              error: error instanceof ReadError && tCodes.has(error.code as never) ? tCodes(error.code as never) : tErrors("internal"),
          }
        : null;

    return (
        <div className="space-y-6">
            <ChurchExportWizard churchId={churchId} contents={contents} initial={followed} onActivity={reload} onDownload={reloadSoon} />
            <section className="space-y-3" aria-labelledby="church-exports-title">
                <div className="space-y-1">
                    <h2 id="church-exports-title" className="text-lg font-semibold">
                        {t("title")}
                    </h2>
                    <p className="text-muted-foreground text-sm">{t("description")}</p>
                </div>
                {failure && !data ? (
                    <LoadFailed failure={failure} retrying={isLoading} onRetry={() => void refresh()} />
                ) : (
                    <DownloadContext value={{ churchId, onDownload: reloadSoon }}>
                        <CallbackDataTable
                            columns={columns}
                            data={shown.data}
                            pagination={shown.pagination}
                            onPageChange={(next) => {
                                if (next === page) return Promise.resolve();
                                return new Promise<void>((resolve) => {
                                    pendingPage.current?.resolve();
                                    pendingPage.current = { page: next, resolve };
                                    setPage(next);
                                });
                            }}
                            emptyMessage={t("empty")}
                        />
                    </DownloadContext>
                )}
            </section>
        </div>
    );
}

function Header({ column }: { column: "requested" | "status" | "downloads" | "file" }) {
    const t = useTranslations("ChurchExport.list");
    return t(column);
}

type EntryProps = { entry: ExportRow };

function Who({ person }: { person: AuditActor }) {
    const t = useTranslations("AuditLog");
    return person.name ? <span>{person.name}</span> : <span className="text-muted-foreground">{t("removedPerson")}</span>;
}

function When({ value }: { value: Date | string }) {
    const format = useFormatter();
    return <span className="text-muted-foreground text-xs whitespace-nowrap">{format.dateTime(new Date(value), "tableTime")}</span>;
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
    const until = expiresAt && format.dateTime(new Date(expiresAt), "tableTime");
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
                <li key={`${by.id}:${new Date(at).getTime()}`} className="flex flex-col">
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
            aria-label={t("downloadOf", { date: format.dateTime(new Date(entry.createdAt), "tableTime") })}
            className={buttonVariants({ variant: "outline", size: "sm" })}>
            <DownloadIcon aria-hidden />
            {t("download")}
        </a>
    );
}
