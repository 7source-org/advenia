"use client";

import { CheckIcon, CopyIcon, DownloadIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef } from "react";
import { useDialogForm } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useCopy } from "@/hooks/use-copy";

type CommonProps = {
    title: string;
    description: string;
    /** Accessible name of the secret field or list */
    label: string;
    doneLabel: string;
    /** When given, adds a Download button saving the secret as a plain-text file */
    downloadFilename?: string;
};

type OneTimeSecretProps = CommonProps & ({ value: string; values?: never } | { values: string[]; value?: never });

/**
 * A secret shown once inside a `FormDialog` (API key, webhook signing secret, backup codes).
 * Esc, outside taps and the top-right close button are disabled: only its explicit button closes the dialog.
 */
export function OneTimeSecret({ title, description, label, doneLabel, downloadFilename, value, values }: OneTimeSecretProps) {
    const tCommon = useTranslations("Common");
    const { close } = useDialogForm({ dirty: false, saving: false, explicitCloseOnly: true });
    const { copied, failed, copy } = useCopy();
    const inputRef = useRef<HTMLInputElement>(null);
    const listRef = useRef<HTMLUListElement>(null);

    const text = values ? values.join("\n") : value;

    function download() {
        if (!downloadFilename) return;
        const url = URL.createObjectURL(new Blob([`${text}\n`], { type: "text/plain;charset=utf-8" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = downloadFilename;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    return (
        <>
            <DialogHeader>
                <DialogTitle>{title}</DialogTitle>
                <DialogDescription>{description}</DialogDescription>
            </DialogHeader>
            {values ? (
                <ul
                    ref={listRef}
                    aria-label={label}
                    translate="no"
                    className="grid grid-cols-2 gap-2 rounded-md border p-3 font-mono text-sm">
                    {values.map((item) => (
                        <li key={item}>{item}</li>
                    ))}
                </ul>
            ) : (
                <div className="flex gap-2">
                    <Input ref={inputRef} readOnly value={value} aria-label={label} translate="no" className="font-mono" />
                    <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        onClick={() => void copy(text, inputRef.current)}
                        aria-label={copied ? tCommon("copied") : tCommon("copy")}>
                        {copied ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
                    </Button>
                </div>
            )}
            {/* Always present in the DOM so screen readers reliably announce changes */}
            <p role="status" className={failed ? "text-sm text-muted-foreground" : "sr-only"}>
                {copied ? tCommon("copied") : failed ? tCommon("copyFailed") : ""}
            </p>
            <DialogFooter>
                {values && (
                    <Button type="button" variant="outline" onClick={() => void copy(text, listRef.current)}>
                        {copied ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
                        {copied ? tCommon("copied") : tCommon("copy")}
                    </Button>
                )}
                {downloadFilename && (
                    <Button type="button" variant="outline" onClick={download}>
                        <DownloadIcon aria-hidden="true" />
                        {tCommon("download")}
                    </Button>
                )}
                <Button type="button" onClick={close}>
                    {doneLabel}
                </Button>
            </DialogFooter>
        </>
    );
}
