"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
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
    const pathname = usePathname();
    const [pending, start] = useTransition();
    const download = () =>
        start(async () => {
            const result = await exportPersonAction(churchId, personId);
            if (!result.ok) return void toast.error(result.error);
            const url = URL.createObjectURL(new Blob([result.data.json], { type: "application/json" }));
            const anchor = document.createElement("a");
            anchor.href = url;
            anchor.download = "person-data.json";
            anchor.click();
            URL.revokeObjectURL(url);
        });
    return (
        <div className="print-hidden flex flex-wrap gap-2">
            <Button variant="outline" disabled={pending} onClick={download}>
                {t(pending ? "preparing" : "download")}
            </Button>
            {showPrintView && (
                <Link href={`${pathname}/${personId}/export`} prefetch={false} className={buttonVariants({ variant: "outline" })}>
                    {t("printView")}
                </Link>
            )}
        </div>
    );
}

export function PrintDataButton() {
    const t = useTranslations("PrivacyExport");
    return (
        <Button className="print-hidden" onClick={() => window.print()}>
            {t("print")}
        </Button>
    );
}
