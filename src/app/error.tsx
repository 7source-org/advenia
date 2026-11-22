"use client";

import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";

// Unexpected error on any page. Details go to the server log (digest), never to the screen.
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
    const t = useTranslations("Errors");
    const tCommon = useTranslations("Common");

    useEffect(() => {
        // Browser side: the server already logged it with the digest; this helps while debugging locally
        // eslint-disable-next-line no-console -- client error boundary, no server logger here
        console.error(error);
    }, [error]);

    return (
        <div className="flex min-h-[60svh] flex-col items-center justify-center gap-4 p-6 text-center">
            <div className="flex flex-col gap-1">
                <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
                <p className="text-muted-foreground">{t("description")}</p>
                {error.digest && <p className="text-xs text-muted-foreground">{t("code", { digest: error.digest })}</p>}
            </div>
            <Button onClick={reset}>{tCommon("tryAgain")}</Button>
        </div>
    );
}
