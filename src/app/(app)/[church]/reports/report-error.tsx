"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { PendingButton } from "@/components/pending-button";

/** A refusal the person can act on (the period, a Ministry, too many Reports), in place of the Report, with "Try again". */
export function ReportError({ message }: { message: string }) {
    const t = useTranslations("Common");
    const router = useRouter();
    const [pending, start] = useTransition();
    return (
        <div className="flex flex-col items-start gap-3 rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-base">
            <p role="alert" className="text-destructive">
                {message}
            </p>
            <PendingButton type="button" variant="outline" size="sm" pending={pending} onClick={() => start(() => router.refresh())}>
                {t("tryAgain")}
            </PendingButton>
        </div>
    );
}
