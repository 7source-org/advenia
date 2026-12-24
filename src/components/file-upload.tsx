"use client";

import { UploadIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { type Ref, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Upload, UploadPurpose } from "@/features/uploads/schemas";

type FileUploadProps = {
    /** Called with the stored upload — pass its id to your Server Action, whose service calls `claimUpload` */
    onUploaded: (upload: Upload) => void;
    /** `accept` of the file input, e.g. "application/pdf,image/*" (a hint only: validate in the service) */
    accept?: string;
    disabled?: boolean;
    /** What the file is for, when its rules aren't every upload's (`UPLOAD_PURPOSES`) */
    purpose?: UploadPurpose;
    /** The button that opens the file chooser: where a form takes the focus for an error of the file */
    ref?: Ref<HTMLButtonElement>;
};

export type UploadOutcome = { ok: true; upload: Upload } | { ok: false; code: string };

/**
 * Sends a file to `POST /api/v1/uploads`, with upload progress (fetch has no upload progress events). The session
 * cookie authenticates it.
 */
export function sendUpload(file: File, onProgress: (percent: number) => void = () => {}, purpose?: UploadPurpose) {
    return new Promise<UploadOutcome>((resolve) => {
        const request = new XMLHttpRequest();
        request.open("POST", `/api/v1/uploads?fileName=${encodeURIComponent(file.name)}${purpose ? `&purpose=${purpose}` : ""}`);
        request.setRequestHeader("Content-Type", file.type || "application/octet-stream");
        request.responseType = "json";
        request.upload.onprogress = (event) => event.lengthComputable && onProgress(Math.round((event.loaded / event.total) * 100));
        request.onload = () =>
            resolve(
                request.status === 201
                    ? { ok: true, upload: request.response as Upload }
                    : { ok: false, code: request.response?.error?.code ?? "UPLOAD_FAILED" },
            );
        request.onerror = () => resolve({ ok: false, code: "UPLOAD_FAILED" });
        request.send(file);
    });
}

/**
 * Uploads a file through the application to private storage (`POST /api/v1/uploads`), with progress. Up to
 * STORAGE_MAX_FILE_SIZE_MB (or its purpose's own limit); the file streams to storage, it is never held whole in the server's memory.
 */
export function FileUpload({ onUploaded, accept, disabled, purpose, ref }: FileUploadProps) {
    const t = useTranslations("FileUpload");
    const tErrors = useTranslations("Errors.codes");
    const input = useRef<HTMLInputElement>(null);
    const [progress, setProgress] = useState<number | null>(null);
    const [error, setError] = useState<string | null>(null);

    async function upload(file: File | undefined) {
        if (!file) return;
        setError(null);
        setProgress(0);
        const outcome = await sendUpload(file, setProgress, purpose);
        setProgress(null);
        if (outcome.ok) return onUploaded(outcome.upload);
        setError(tErrors.has(outcome.code as never) ? tErrors(outcome.code as never) : t("failed"));
    }

    return (
        <div className="flex flex-col gap-2">
            <input
                ref={input}
                type="file"
                accept={accept}
                aria-label={t("choose")}
                className="hidden"
                onChange={(event) => {
                    void upload(event.target.files?.[0]);
                    event.target.value = "";
                }}
            />
            <Button
                ref={ref}
                type="button"
                variant="outline"
                className="self-start"
                disabled={disabled || progress !== null}
                onClick={() => input.current?.click()}>
                <UploadIcon /> {progress === null ? t("choose") : t("uploading", { percent: progress })}
            </Button>
            {progress !== null && (
                <progress className="h-1 w-full max-w-xs accent-primary" value={progress} max={100} aria-label={t("progress")} />
            )}
            {error && (
                <p role="alert" className="text-sm text-destructive">
                    {error}
                </p>
            )}
        </div>
    );
}
