"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

/** Opens the browser's print dialog on a print-ready data page (the print stylesheet hides what is marked print-hidden). */
export function PrintDataButton() {
    const t = useTranslations("PrivacyExport");
    return (
        <Button className="print-hidden" onClick={() => window.print()}>
            {t("print")}
        </Button>
    );
}
