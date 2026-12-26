"use client";

import { catchError, type ErrorInfo } from "next/error";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { LoadFailed } from "@/components/empty-state";

function FailedTab({ retry }: Pick<ErrorInfo, "retry">) {
    const t = useTranslations("ChurchSettings");
    const [retrying, startRetry] = useTransition();
    return (
        <LoadFailed
            className="max-w-xl rounded-2xl border bg-card"
            failure={{ error: t("tabFailed") }}
            retrying={retrying}
            onRetry={() => startRetry(() => retry())}
        />
    );
}

/** Keeps a failure in one settings tab contained so the other tabs remain usable. */
export const SettingsTabBoundary = catchError((_props: object, { retry }: ErrorInfo) => <FailedTab retry={retry} />);
