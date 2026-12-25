"use client";

import { DownloadIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { PendingButton } from "@/components/pending-button";
import type { Button } from "@/components/ui/button";
import type { ReportFormat } from "@/features/reports/schemas";
import { type TooMany, useFileRequest } from "@/hooks/use-file-request";

/** The file name the route sent (`Content-Disposition: attachment; filename*=UTF-8''...`). */
function attachmentNameOf(response: Response, fallback: string) {
    const match = /filename\*=UTF-8''([^;]+)/i.exec(response.headers.get("content-disposition") ?? "");
    return match ? decodeURIComponent(match[1]!) : fallback;
}

type Props = {
    path: string;
    format: ReportFormat;
    fallbackName: string;
    /** What the button and its refusals say. From the server, `tooMany` is a text */
    texts: { label: string; failed: string; tooMany: TooMany };
} & Pick<React.ComponentProps<typeof Button>, "variant" | "size">;

/**
 * Downloads a file from its `/api/v1` route (`path`, with its query), so that a refusal is told here instead of opening the
 * route's answer. A Report is a `ReportDownload`.
 */
export function FileDownload({ path, format, fallbackName, texts, variant = "outline", size = "sm" }: Props) {
    const requestFile = useFileRequest(texts.tooMany);
    const [busy, setBusy] = useState(false);

    async function download() {
        setBusy(true);
        try {
            const { response, error } = await requestFile(path, format);
            if (!response) {
                toast.error(error ?? texts.failed);
                return;
            }
            const url = URL.createObjectURL(await response.blob());
            const link = document.createElement("a");
            link.href = url;
            link.download = attachmentNameOf(response, fallbackName);
            link.click();
            URL.revokeObjectURL(url);
        } catch {
            toast.error(texts.failed);
        } finally {
            setBusy(false);
        }
    }

    return (
        <PendingButton variant={variant} size={size} onClick={download} pending={busy}>
            <DownloadIcon />
            {texts.label}
        </PendingButton>
    );
}
