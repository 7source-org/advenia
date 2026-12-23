"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { toastFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { buttonVariants } from "@/components/ui/button";
import { useServerAction } from "@/hooks/use-server-action";
import { exportPersonAction } from "./actions";

export function PersonExport({
    churchId,
    personId,
    showPrintView = true,
}: {
    churchId: string;
    personId: string;
    showPrintView?: boolean;
}) {
    const t = useTranslations("PrivacyExport");
    const call = useServerAction();
    const pathname = usePathname();
    const [pending, start] = useTransition();
    const download = () =>
        start(async () => {
            const result = await call(exportPersonAction, churchId, personId);
            if (!result.ok) return void toastFailure(result);
            const url = URL.createObjectURL(new Blob([result.data.json], { type: "application/json" }));
            const anchor = document.createElement("a");
            anchor.href = url;
            anchor.download = "person-data.json";
            anchor.click();
            URL.revokeObjectURL(url);
        });
    return (
        <div className="print-hidden flex flex-wrap gap-2">
            <PendingButton variant="outline" pending={pending} pendingLabel={t("preparing")} onClick={download}>
                {t("download")}
            </PendingButton>
            {showPrintView && (
                <Link href={`${pathname}/${personId}/export`} prefetch={false} className={buttonVariants({ variant: "outline" })}>
                    {t("printView")}
                </Link>
            )}
        </div>
    );
}
