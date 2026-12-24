"use client";

import { DownloadIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { PendingButton } from "@/components/pending-button";
import type { Button } from "@/components/ui/button";
import type { ReportFileFormat } from "@/features/reports/schemas";
import { useFileRequest } from "@/hooks/use-file-request";

/** The file name the route sent (`Content-Disposition: attachment; filename*=UTF-8''...`). */
function attachmentNameOf(response: Response, fallback: string) {
    const match = /filename\*=UTF-8''([^;]+)/i.exec(response.headers.get("content-disposition") ?? "");
    return match ? decodeURIComponent(match[1]!) : fallback;
}

type Props = {
    path: string;
    format: ReportFileFormat;
    fallbackName: string;
    /** What the button and its refusals say, where the file is not a Report */
    texts?: { label: string; failed: string; tooMany: string };
} & Pick<React.ComponentProps<typeof Button>, "variant" | "size">;

/**
 * Downloads the Report on screen (or the Assignment history, or a notice-board sheet) from its `/api/v1` route; `path`
 * carries its filters and order.
 */
export function FileDownload({ path, format, fallbackName, texts, variant = "outline", size = "sm" }: Props) {
    const t = useTranslations("Reports.download");
    const requestFile = useFileRequest(texts?.tooMany);
    const failed = texts?.failed ?? t("failed");
    const [busy, setBusy] = useState(false);

    async function download() {
        setBusy(true);
        try {
            const { response, error } = await requestFile(path, format);
            if (!response) {
                toast.error(error ?? failed);
                return;
            }
            const url = URL.createObjectURL(await response.blob());
            const link = document.createElement("a");
            link.href = url;
            link.download = attachmentNameOf(response, fallbackName);
            link.click();
            URL.revokeObjectURL(url);
        } catch {
            toast.error(failed);
        } finally {
            setBusy(false);
        }
    }

    return (
        <PendingButton variant={variant} size={size} onClick={download} pending={busy}>
            <DownloadIcon />
            {texts?.label ?? t(format)}
        </PendingButton>
    );
}
