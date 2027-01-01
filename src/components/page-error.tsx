"use client";

import { useTranslations } from "next-intl";
import { useEffect, useTransition } from "react";
import { PendingButton } from "@/components/pending-button";
import { cn } from "@/lib/utils";

export type PageErrorProps = {
    error: Error & { digest?: string };
    /** Reads the page from the server again; Next's `reset` would only render the same failed answer */
    retry: () => void;
};

/** An unexpected error on a page. Details go to the server log (digest), never to the screen. */
export function PageError({ error, retry, className }: PageErrorProps & { className?: string }) {
    const t = useTranslations("Errors");
    const tCommon = useTranslations("Common");
    const [retrying, startRetry] = useTransition();

    useEffect(() => {
        // Browser side: the server already logged it with the digest; this helps while debugging locally
        // eslint-disable-next-line no-console -- client error boundary, no server logger here
        console.error(error);
    }, [error]);

    return (
        <div className={cn("flex flex-col items-center justify-center gap-4 text-center", className)}>
            <div className="flex flex-col gap-1">
                <h1 className="type-title">{t("title")}</h1>
                <p className="text-muted-foreground">{t("description")}</p>
                {error.digest && (
                    <p className="text-sm text-muted-foreground">
                        {t.rich("code", { digest: error.digest, code: (chunks) => <span translate="no">{chunks}</span> })}
                    </p>
                )}
            </div>
            <PendingButton pending={retrying} onClick={() => startRetry(() => retry())}>
                {tCommon("tryAgain")}
            </PendingButton>
        </div>
    );
}
