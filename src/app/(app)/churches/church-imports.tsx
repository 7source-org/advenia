"use client";

import { CircleAlertIcon, Loader2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect } from "react";
import { type ChurchImport, isImportInProgress } from "@/features/church-transfer/schemas";

const POLL_MS = 3000;

/** The imports on their way and those that failed lately, kept up to date, with the list of Churches, while one runs. */
export function ChurchImports({ imports }: { imports: ChurchImport[] }) {
    const t = useTranslations("Churches.import");
    const router = useRouter();
    const inProgress = imports.some(isImportInProgress);

    useEffect(() => {
        if (!inProgress) return;
        const interval = setInterval(() => router.refresh(), POLL_MS);
        return () => clearInterval(interval);
    }, [inProgress, router]);

    return (
        // Always there, so that a screen reader hears what appears in it
        <section aria-label={t("listTitle")} role="status" className={imports.length ? "flex flex-col gap-2" : "hidden"}>
            {imports.map((item) => (
                <ImportState key={item.id} item={item} />
            ))}
        </section>
    );
}

function ImportState({ item }: { item: ChurchImport }) {
    const t = useTranslations("Churches.import");
    const tErrors = useTranslations("Errors.codes");
    const format = useFormatter();
    const church = item.sourceChurchName;
    const { status } = item;
    const ended = status === "done" || status === "failed";
    const Icon = ended ? CircleAlertIcon : Loader2Icon;
    return (
        <div className="bg-muted/40 flex gap-3 rounded-lg border p-4 text-sm">
            <Icon
                aria-hidden
                className={ended ? "text-destructive size-5 shrink-0" : "size-5 shrink-0 animate-spin motion-reduce:animate-none"}
            />
            <div className="space-y-1">
                <p className="font-medium">
                    {ended
                        ? t("failed", { church, date: format.dateTime(item.finishedAt ?? item.createdAt, { dateStyle: "long" }) })
                        : t("inProgress", { church })}
                </p>
                <p className="text-muted-foreground">
                    {ended ? tErrors(item.failureCode ?? "CHURCH_IMPORT_FAILED") : [t(status), t("progressHint")].join(". ")}
                </p>
            </div>
        </div>
    );
}
