"use client";

import { useTranslations } from "next-intl";
import { type RefObject, useEffect, useRef, useState } from "react";
import { FormDialog } from "@/components/form-dialog";
import { FormSkeleton } from "@/components/form-skeleton";
import { OnDemand, preloadOnApproach } from "@/components/on-demand";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useApiRequest } from "@/hooks/use-api-request";
import { type KnowledgeCategory, knowledgeRoot, type KnowledgeSource, type Named } from "./knowledge-api";

// Only the dialog's title comes with the page. The form, with the schemas and the upload, arrives when someone approaches a
// button that opens it.
const loadSourceForm = () => import("./knowledge-source-form");

/** For the buttons that open the dialog. */
export const preloadSourceForm = preloadOnApproach(loadSourceForm);

export type SourceFormProps = {
    churchId: string;
    categories: KnowledgeCategory[];
    ministries: Named[];
    /** Whether the person may offer a source to specific people */
    choosesPeople: boolean;
    onSaved: () => void;
};

type SourceDialogProps = SourceFormProps & {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** The source to edit; none for a new one */
    sourceId: string | undefined;
};

/** Creates a source, or edits one read whole from the API (its text and named targets) at each opening. */
export function KnowledgeSourceDialog({ open, onOpenChange, sourceId, ...form }: SourceDialogProps) {
    const t = useTranslations("Knowledge");
    const title = useRef<HTMLHeadingElement>(null);
    return (
        <FormDialog
            open={open}
            onOpenChange={onOpenChange}
            className="max-h-[90vh] overflow-y-auto sm:max-w-2xl"
            // While a source loads, the title has the focus: the buttons change with the answer
            initialFocus={sourceId ? title : undefined}>
            <DialogHeader>
                <DialogTitle ref={title} tabIndex={-1} className="outline-none">
                    {t(sourceId ? "editSource" : "newSource")}
                </DialogTitle>
            </DialogHeader>
            {sourceId ? (
                <EditSource {...form} sourceId={sourceId} title={title} />
            ) : (
                <OnDemand load={loadSourceForm} fallback={<FormSkeleton fields={5} />} takesFocus>
                    {({ KnowledgeSourceForm }) => <KnowledgeSourceForm {...form} />}
                </OnDemand>
            )}
        </FormDialog>
    );
}

/** The form once it and the source are here; the source comes with its version, as this opening read it. */
function EditSource({ sourceId, title, ...form }: SourceFormProps & { sourceId: string; title: RefObject<HTMLHeadingElement | null> }) {
    const t = useTranslations("Knowledge");
    const common = useTranslations("Common");
    const request = useApiRequest();
    const [record, setRecord] = useState<KnowledgeSource>();
    const [failure, setFailure] = useState<{ error: string; code?: string }>();
    const [attempt, setAttempt] = useState(0);
    const address = `${knowledgeRoot(form.churchId)}sources/${sourceId}`;

    useEffect(() => {
        const controller = new AbortController();
        void request<KnowledgeSource>(address, { signal: controller.signal }).then((result) => {
            if (controller.signal.aborted) return;
            if (result.ok) setRecord(result.data);
            else setFailure(result);
        });
        return () => controller.abort();
    }, [address, attempt, request]);

    function retry() {
        title.current?.focus();
        setFailure(undefined);
        setAttempt(attempt + 1);
    }

    const waiting = (
        <div className="grid gap-4">
            {failure ? (
                <div className="flex flex-col items-start gap-3">
                    <p role="alert" className="text-destructive text-sm">
                        {t("loadFailed")} {failure.error}
                    </p>
                    <Button type="button" variant="outline" onClick={retry}>
                        {common("tryAgain")}
                    </Button>
                </div>
            ) : (
                <FormSkeleton fields={5} />
            )}
            <DialogFooter>
                <DialogClose render={<Button type="button" variant="outline" />}>{common("cancel")}</DialogClose>
            </DialogFooter>
        </div>
    );
    return (
        <OnDemand load={loadSourceForm} fallback={waiting}>
            {({ KnowledgeSourceForm }) => (record ? <KnowledgeSourceForm {...form} record={record} /> : waiting)}
        </OnDemand>
    );
}
