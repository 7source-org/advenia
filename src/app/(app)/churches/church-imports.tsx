"use client";

import { CircleAlertIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { type ChurchImport, isImportInProgress } from "@/features/church-transfer/schemas";
import { usePrivateRead } from "@/hooks/use-private-read";
import type { Paginated } from "@/lib/api/pagination";

const POLL_MS = 3000;
const FAILED_CURRENT_MS = 24 * 60 * 60 * 1000;

type ImportItem = Omit<ChurchImport, "createdAt" | "finishedAt"> & {
    createdAt: Date | string;
    finishedAt: Date | string | null;
};

const inProgress = (item: ImportItem): item is ImportItem & { status: "queued" | "checking" | "importing" } =>
    item.status !== "done" && item.status !== "failed";

/** The imports on their way and those that failed lately, kept up to date through SWR while one runs. */
export function ChurchImports({ imports }: { imports: ChurchImport[] }) {
    const t = useTranslations("Churches.import");
    const now = useNow().getTime();
    const router = useRouter();
    const [watched, setWatched] = useState<string[]>(() => imports.filter(isImportInProgress).map((item) => item.id));
    const [completed, setCompleted] = useState<Pick<ImportItem, "id" | "sourceChurchName">[]>([]);
    const refreshed = useRef(new Set<string>());

    const incoming = imports.filter(isImportInProgress).map((item) => item.id);
    const missing = incoming.filter((id) => !watched.includes(id));
    if (missing.length > 0) setWatched([...watched, ...missing]);

    const [every, setEvery] = useState(() => (imports.some(isImportInProgress) ? POLL_MS : 0));
    if (missing.length > 0 && every === 0) setEvery(POLL_MS);

    const { data: polled } = usePrivateRead<Paginated<ImportItem>>("instance", "/api/v1/church-imports", {
        enabled: watched.length > 0,
        every,
    });

    const initialIds = new Set(imports.map((item) => item.id));
    const shown: ImportItem[] = polled
        ? polled.data
              .filter((item) => {
                  if (inProgress(item)) return true;
                  if (item.status !== "failed") return false;
                  if (initialIds.has(item.id) || watched.includes(item.id)) return true;
                  const finishedAt = item.finishedAt ? new Date(item.finishedAt).getTime() : 0;
                  return now - finishedAt < FAILED_CURRENT_MS;
              })
              .toSorted((a, b) => Number(inProgress(b)) - Number(inProgress(a)))
        : imports;

    const stillRunning = polled ? polled.data.some(inProgress) : imports.some(isImportInProgress);
    if (every > 0 && polled && !stillRunning) setEvery(0);

    useEffect(() => {
        if (!polled) return;
        const finished = polled.data.filter((item) => watched.includes(item.id) && !inProgress(item) && !refreshed.current.has(item.id));
        if (finished.length === 0) return;
        for (const item of finished) refreshed.current.add(item.id);
        const done = finished.filter((item) => item.status === "done");
        if (done.length > 0) {
            setCompleted((previous) => [...previous, ...done.map(({ id, sourceChurchName }) => ({ id, sourceChurchName }))]);
        }
        // Background import finished: refresh once so the Churches list shows the newly imported Church
        router.refresh();
    }, [polled, router, watched]);

    return (
        // Always in the accessibility tree (never `hidden`), so screen readers announce what appears in it
        <section aria-label={t("listTitle")} role="status" className={shown.length ? "flex flex-col gap-2" : "sr-only"}>
            {shown.map((item) => (
                <ImportState key={item.id} item={item} />
            ))}
            {completed.map((item) => (
                <p key={item.id} className="sr-only">
                    {t("completed", { church: item.sourceChurchName })}
                </p>
            ))}
        </section>
    );
}

function ImportState({ item }: { item: ImportItem }) {
    const t = useTranslations("Churches.import");
    const tErrors = useTranslations("Errors.codes");
    const format = useFormatter();
    const church = item.sourceChurchName;
    const running = inProgress(item);
    return (
        <div className="bg-muted/40 flex gap-3 rounded-lg border p-4 text-base">
            {running ? (
                <Spinner className="size-5 shrink-0" />
            ) : (
                <CircleAlertIcon aria-hidden className="text-destructive size-5 shrink-0" />
            )}
            <div className="space-y-1">
                <p className="font-medium">
                    {running
                        ? t("inProgress", { church })
                        : t("failed", { church, date: format.dateTime(new Date(item.finishedAt ?? item.createdAt), "text") })}
                </p>
                <p className="text-muted-foreground">
                    {running ? [t(item.status), t("progressHint")].join(". ") : tErrors(item.failureCode ?? "CHURCH_IMPORT_FAILED")}
                </p>
            </div>
        </div>
    );
}
