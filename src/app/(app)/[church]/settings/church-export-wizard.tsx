"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { DownloadIcon, TriangleAlertIcon } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { useRouter, useSearchParams } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { ActionFailure, toastFailure } from "@/components/action-failure";
import { ExportPasswordField } from "@/components/export-password-field";
import { PendingButton } from "@/components/pending-button";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import {
    type ChurchExport,
    type ChurchExportContents,
    type ExportPasswordForm,
    exportPasswordFormSchema,
} from "@/features/church-transfer/schemas";
import { usePrivateCache, usePrivateRead } from "@/hooks/use-private-read";
import { useServerAction } from "@/hooks/use-server-action";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { cn } from "@/lib/utils";
import { requestChurchExportAction } from "./export-actions";

const STEPS = ["read", "password", "follow"] as const;
type Step = (typeof STEPS)[number];
const POLL_MS = 3000;

type ExportState = Omit<ChurchExport, "createdAt" | "expiresAt"> & {
    createdAt: Date | string;
    expiresAt: Date | string | null;
};

/** For a plain link: the browser streams the file to disk, however large, and the API audits it. */
export const churchExportFileUrl = (churchId: string, exportId: string) => `/api/v1/churches/${churchId}/exports/${exportId}/file`;

type ChurchExportWizardProps = {
    churchId: string;
    contents: ChurchExportContents;
    /** The export the URL names, when someone comes back to it (a reload, the Notification, the e-mail) */
    initial: ChurchExport | null;
    /** An export was requested or changed its state: the list of exports is out of date */
    onActivity: () => void;
    /** A download just started: the audit log updates shortly after */
    onDownload?: () => void;
};

/** The settings' address with the export being followed, so that a reload or a shared link comes back to it. */
function addressFollowing(exportId: string | null) {
    const url = new URL(window.location.href);
    url.searchParams.set("tab", "export");
    if (exportId) url.searchParams.set("export", exportId);
    else url.searchParams.delete("export");
    return url.pathname + url.search;
}

/** Exports the Church in three steps: read what goes and acknowledge it, choose the password, follow and download. */
export function ChurchExportWizard({ churchId, contents, initial, onActivity, onDownload }: ChurchExportWizardProps) {
    const t = useTranslations("ChurchExport");
    const [step, setStep] = useState<Step>(initial ? "follow" : "read");
    const [acknowledged, setAcknowledged] = useState(false);
    const [current, setCurrent] = useState<ExportState | null>(initial);
    const content = useRef<HTMLDivElement>(null);
    const router = useRouter();
    const address = useSearchParams().get("export");
    const [opened, setOpened] = useState(address);

    // A link followed from this very page, a Notification's, opens its export once the page has read it
    if (address !== opened && (address === null || address === initial?.id)) {
        setOpened(address);
        if (initial && address !== null && address !== current?.id) {
            setCurrent(initial);
            setStep("follow");
        }
    }

    function go(next: Step) {
        setStep(next);
        // The control that had the focus is gone with its step: the new step takes it, and is read out
        requestAnimationFrame(() => content.current?.focus());
    }

    function follow(next: ExportState) {
        setCurrent(next);
        router.replace(addressFollowing(next.id), { scroll: false });
        go("follow");
        onActivity();
    }

    function update(next: ExportState) {
        setCurrent(next);
        if (next.status !== current?.status) onActivity();
    }

    function startOver() {
        setCurrent(null);
        setAcknowledged(false);
        router.replace(addressFollowing(null), { scroll: false });
        go("read");
    }

    return (
        <Card className="max-w-3xl">
            <CardHeader>
                <CardTitle>{t("title")}</CardTitle>
                <CardDescription>{t("description")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
                <StepList current={step} />
                <div ref={content} tabIndex={-1} role="group" aria-label={t(`steps.${step}`)} className="outline-none">
                    {step === "read" && (
                        <ReadStep
                            contents={contents}
                            acknowledged={acknowledged}
                            onAcknowledge={setAcknowledged}
                            onContinue={() => go("password")}
                        />
                    )}
                    {step === "password" && <PasswordStep churchId={churchId} onBack={() => go("read")} onRequested={follow} />}
                    {step === "follow" && current && (
                        <FollowStep
                            churchId={churchId}
                            current={current}
                            onChange={update}
                            onDownload={onDownload ?? onActivity}
                            onStartOver={startOver}
                        />
                    )}
                </div>
            </CardContent>
        </Card>
    );
}

/** The design system's Steps: a bar over each step's number and name, filled up to the current one. */
function StepList({ current }: { current: Step }) {
    const t = useTranslations("ChurchExport.steps");
    const position = STEPS.indexOf(current);
    return (
        <ol aria-label={t("label")} className="flex gap-2">
            {STEPS.map((step, index) => (
                <li
                    key={step}
                    aria-current={index === position ? "step" : undefined}
                    className={cn("flex flex-1 flex-col gap-2 text-sm", index === position ? "font-semibold" : "text-muted-foreground")}>
                    <span aria-hidden className={cn("h-1.5 rounded-full border", index <= position && "border-primary bg-primary")} />
                    <span>{[index + 1, t(step)].join(". ")}</span>
                </li>
            ))}
        </ol>
    );
}

type ReadStepProps = {
    contents: ChurchExportContents;
    acknowledged: boolean;
    onAcknowledge: (acknowledged: boolean) => void;
    onContinue: () => void;
};

function ReadStep({ contents, acknowledged, onAcknowledge, onContinue }: ReadStepProps) {
    const t = useTranslations("ChurchExport");
    const lists = [
        { title: t("exportedTitle"), items: contents.exported },
        { title: t("notExportedTitle"), items: contents.notExported },
    ];
    return (
        <div className="space-y-6">
            <div className="bg-muted/40 flex gap-3 rounded-lg border p-4">
                <TriangleAlertIcon aria-hidden className="text-muted-foreground mt-0.5 size-5 shrink-0" />
                <div className="space-y-1 text-base">
                    <p className="font-medium">{t("warningTitle")}</p>
                    <p>{contents.warning}</p>
                </div>
            </div>
            <div className="grid gap-6 md:grid-cols-2">
                {lists.map(({ title, items }) => (
                    <section key={title} className="space-y-2">
                        <h3 className="font-medium">{title}</h3>
                        <ul className="list-disc space-y-1 ps-5 text-base">
                            {items.map(({ key, text }) => (
                                <li key={key}>{text}</li>
                            ))}
                        </ul>
                    </section>
                ))}
            </div>
            <Field orientation="horizontal">
                {/* Base UI renders the checkbox as a span: aria-labelledby names it */}
                <Checkbox
                    id="export-acknowledged"
                    aria-labelledby="export-acknowledged-label"
                    checked={acknowledged}
                    onCheckedChange={onAcknowledge}
                />
                <FieldLabel id="export-acknowledged-label" htmlFor="export-acknowledged" className="font-normal">
                    {contents.acknowledgement}
                </FieldLabel>
            </Field>
            <Button disabled={!acknowledged} onClick={onContinue}>
                {t("continue")}
            </Button>
        </div>
    );
}

type PasswordStepProps = { churchId: string; onBack: () => void; onRequested: (requested: ExportState) => void };

function PasswordStep({ churchId, onBack, onRequested }: PasswordStepProps) {
    const t = useTranslations("ChurchExport");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const cache = usePrivateCache({ churchId });
    const schema = useMemo(() => exportPasswordFormSchema(tValidation), [tValidation]);
    const form = useForm<ExportPasswordForm>({ resolver: zodResolver(schema), defaultValues: { password: "", confirmPassword: "" } });
    const { isSubmitting, isDirty } = form.formState;
    // Another tab keeps the passwords; the link of another export would take their place
    const { question } = useUnsavedChanges(isDirty);

    async function onSubmit({ password }: ExportPasswordForm) {
        const result = await call(requestChurchExportAction, churchId, { acknowledged: true, password });
        if (result.ok) return onRequested(result.data);
        const { exportId } = (result.details ?? {}) as { exportId?: string };
        if (result.code !== "CHURCH_EXPORT_IN_PROGRESS" || !exportId) return applyRefusal(form, result);
        // Someone else's request came first: follow that one
        toastFailure(result);
        try {
            const running = await cache.read<ExportState>(`/api/v1/churches/${churchId}/exports/${exportId}`);
            onRequested(running);
        } catch {
            // The toast already explained that another export is running
        }
    }

    return (
        <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate className="max-w-xl">
            <FieldGroup>
                <p className="bg-muted/40 rounded-lg border p-4 text-base">{t("passwordWarning")}</p>
                {(["password", "confirmPassword"] as const).map((name) => (
                    <Controller
                        key={name}
                        name={name}
                        control={form.control}
                        render={({ field, fieldState }) => (
                            <ExportPasswordField {...field} name={name} id={`export-${name}`} error={fieldState.error?.message} />
                        )}
                    />
                ))}
                <ActionFailure failure={failureOf(form)} />
                <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" disabled={isSubmitting} onClick={onBack}>
                        {t("back")}
                    </Button>
                    <PendingButton type="submit" pending={isSubmitting} pendingLabel={t("requesting")}>
                        {t("generate")}
                    </PendingButton>
                </div>
            </FieldGroup>
            {question}
        </form>
    );
}

type FollowStepProps = {
    churchId: string;
    current: ExportState;
    onChange: (current: ExportState) => void;
    onDownload: () => void;
    onStartOver: () => void;
};

function FollowStep({ churchId, current, onChange, onDownload, onStartOver }: FollowStepProps) {
    const t = useTranslations("ChurchExport");
    const tErrors = useTranslations("Errors.codes");
    const format = useFormatter();
    const { id, status } = current;
    const inProgress = status === "queued" || status === "generating";

    const { data: polled, error } = usePrivateRead<ExportState>({ churchId }, `/api/v1/churches/${churchId}/exports/${id}`, {
        enabled: inProgress,
        every: POLL_MS,
    });

    const lastSeen = useRef<ExportState | undefined>(undefined);
    useEffect(() => {
        if (!polled || polled === lastSeen.current) return;
        lastSeen.current = polled;
        onChange(polled);
    }, [onChange, polled]);

    const shown = polled ?? current;
    const shownInProgress = shown.status === "queued" || shown.status === "generating";

    return (
        <div className="space-y-4">
            <div role="status" className="space-y-1">
                {shownInProgress && (
                    <>
                        <p className="flex items-center gap-2 font-medium">
                            <Spinner />
                            {t("generatingTitle")}
                        </p>
                        <p className="text-muted-foreground text-sm">{t("generatingBody")}</p>
                    </>
                )}
                {shown.status === "ready" && (
                    <>
                        <p className="font-medium">{t("readyTitle")}</p>
                        <p className="text-muted-foreground text-sm">
                            {t("readyBody", { until: format.dateTime(new Date(shown.expiresAt!), "tableTime") })}
                        </p>
                    </>
                )}
                {shown.status === "failed" && (
                    <>
                        <p className="font-medium">{t("failedTitle")}</p>
                        <p className="text-muted-foreground text-sm">{tErrors(shown.failureCode ?? "CHURCH_EXPORT_FAILED")}</p>
                    </>
                )}
                {shown.status === "expired" && (
                    <>
                        <p className="font-medium">{t("expiredTitle")}</p>
                        <p className="text-muted-foreground text-sm">{tErrors("CHURCH_EXPORT_EXPIRED")}</p>
                    </>
                )}
            </div>
            {shownInProgress && error && (
                <p role="alert" className="text-destructive text-sm">
                    {t("checkFailed")}
                </p>
            )}
            {shown.status === "ready" && (
                <>
                    <a href={churchExportFileUrl(churchId, id)} download onClick={onDownload} className={buttonVariants()}>
                        <DownloadIcon aria-hidden />
                        {t("download", {
                            size: format.number(Math.max(shown.size! / 1_000_000, 0.1), { maximumFractionDigits: 1 }),
                        })}
                    </a>
                    <p className="bg-muted/40 rounded-lg border p-4 text-base">{t("advice")}</p>
                </>
            )}
            {!shownInProgress && (
                <div>
                    <Button variant="outline" onClick={onStartOver}>
                        {t("startOver")}
                    </Button>
                </div>
            )}
        </div>
    );
}
