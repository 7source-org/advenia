"use client";

import { ArrowLeftIcon, ArrowLeftRightIcon, ForwardIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { SWAP_REASON_MAX_LENGTH } from "@/features/swaps/constants";
import type { CreateSwapInput, SwapKind } from "@/features/swaps/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { cn } from "@/lib/utils";
import { createSwapAction, loadSwapOptionsAction } from "./actions";
import type { ComposerData, ComposerOptions } from "./composer-data";
import { SwapBeforeAfter } from "./swap-before-after";
import { HandoverPicker, PickerNotice, SwapTargetPicker } from "./swap-pickers";
import { ConflictWarningCallout, useAssignmentLine } from "./swap-text";

const KINDS = [
    { kind: "swap", Icon: ArrowLeftRightIcon },
    { kind: "handover", Icon: ForwardIcon },
] as const;

/** Keeps its own text, read from the form on sending, so typing renders nothing else. */
function ReasonField() {
    const t = useTranslations("Swaps");
    const id = useId();
    const [reason, setReason] = useState("");
    return (
        <Field>
            <div className="flex items-center justify-between gap-2">
                <FieldLabel htmlFor={id}>{t("reasonOptional")}</FieldLabel>
                <span className="text-xs text-muted-foreground">
                    {t("reasonCounter", { count: reason.length, max: SWAP_REASON_MAX_LENGTH })}
                </span>
            </div>
            <Textarea
                id={id}
                name="reason"
                value={reason}
                maxLength={SWAP_REASON_MAX_LENGTH}
                rows={3}
                placeholder={t("reasonPlaceholder")}
                onChange={(event) => setReason(event.target.value)}
            />
            <FieldDescription>{t("reasonPrivacyHint")}</FieldDescription>
        </Field>
    );
}

/**
 * Proposes a Swap or a Handover. The address chooses what it opens with, so the page gives it a `key` made of the
 * address; what is chosen afterwards stays here.
 */
export function SwapComposer({ churchId, churchSlug, initial }: { churchId: string; churchSlug: string; initial: ComposerData }) {
    const t = useTranslations("Swaps");
    const common = useTranslations("Common");
    const router = useRouter();
    const call = useServerAction();
    const line = useAssignmentLine();
    const assignmentSelectId = useId();
    const { assignments } = initial;

    const [sourceId, setSourceId] = useState(initial.assignmentId);
    const [kind, setKind] = useState<SwapKind>(initial.kind);
    /** What was last read, and for which Assignment; null data when the read failed */
    const [read, setRead] = useState<{ assignmentId: string; data: ComposerOptions | null } | null>(
        initial.options && { assignmentId: initial.options.assignmentId, data: initial.options },
    );
    const [targetId, setTargetId] = useState(initial.targetAssignmentId);
    const [recipientId, setRecipientId] = useState<string | null>(null);
    const [submitting, startSubmit] = useTransition();
    const [sent, setSent] = useState(false);
    const sending = submitting || sent;

    // Never another Assignment in place of the chosen one: the request would be about something the person did not pick.
    const source = assignments.find(({ id }) => id === sourceId) ?? null;
    const missingId = source && read?.assignmentId !== source.id ? source.id : null;
    const options = source && !missingId ? (read?.data ?? null) : null;

    useEffect(() => {
        if (!missingId) return;
        let cancelled = false;
        call(loadSwapOptionsAction, churchId, missingId).then((result) => {
            if (cancelled) return;
            setRead({ assignmentId: missingId, data: result.ok ? result.data : null });
            if (!result.ok) toastFailure(result);
        });
        return () => {
            cancelled = true;
        };
    }, [call, churchId, missingId]);

    const target = (kind === "swap" && options?.swapTargets.find(({ assignmentId }) => assignmentId === targetId)) || null;
    const recipient = (kind === "handover" && options?.handoverRecipients.find(({ personId }) => personId === recipientId)) || null;
    const recipientName = target?.personName ?? recipient?.name;
    // Sending the request takes the Assignment out of the list, which is no news to whoever is sending it.
    const sourceUnavailable = sourceId !== null && !source && !sending;
    const targetUnavailable =
        kind === "swap" && targetId !== null && !target && !sending && (sourceId === null || options?.blocker === null);

    function chooseSource(assignmentId: string) {
        setSourceId(assignmentId);
        if (!initial.targetAssignmentId) setTargetId(null);
        setRecipientId(null);
    }

    function chooseKind(next: SwapKind) {
        setKind(next);
        if (next === "swap") setRecipientId(null);
        else setTargetId(null);
    }

    function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (sending || !options || options.blocker !== null || !(target || recipient)) return;
        const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim() || null;
        const own = { requesterAssignmentId: options.assignmentId, requesterSchedulePublishedAt: options.publishedAt, reason };
        const input: CreateSwapInput = target
            ? { kind: "swap", ...own, targetAssignmentId: target.assignmentId, targetSchedulePublishedAt: target.publishedAt }
            : { kind: "handover", ...own, recipientPersonId: recipient!.personId };
        startSubmit(async () => {
            const result = await call(createSwapAction, churchId, input);
            if (!result.ok) return toastFailure(result);
            setSent(true);
            toast.success(t("createdToast"));
            router.replace(`/${churchSlug}/swaps?request=${result.data.id}`);
        });
    }

    const close = () => router.replace(`/${churchSlug}/swaps`);

    const header = (
        <>
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1">
                    <h1 className="type-title">{t("composerTitle")}</h1>
                    <p className="text-sm text-muted-foreground">{t("composerDescription")}</p>
                </div>
                <Button type="button" variant="outline" onClick={close}>
                    <ArrowLeftIcon className="mr-1.5 size-4" aria-hidden="true" />
                    {t("backToList")}
                </Button>
            </div>
            {(sourceUnavailable || targetUnavailable) && (
                <p role="status" className="rounded-lg border bg-muted/40 p-3 text-sm">
                    {sourceUnavailable ? t("assignmentUnavailable") : t("targetUnavailable")}
                </p>
            )}
        </>
    );

    if (assignments.length === 0 && !sending) {
        return (
            <section className="space-y-6">
                {header}
                <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">{t("nothingToOffer")}</p>
            </section>
        );
    }

    return (
        <section className="space-y-6">
            {header}
            <form method="post" onSubmit={handleSubmit} className="grid gap-6 lg:grid-cols-2">
                <div className="space-y-5 rounded-xl border bg-card p-5 text-card-foreground">
                    <Field>
                        <FieldLabel htmlFor={assignmentSelectId}>{t("stepAssignment")}</FieldLabel>
                        {/* eslint-disable-next-line no-restricted-syntax -- native select kept for existing Playwright selectOption flow */}
                        <select
                            id={assignmentSelectId}
                            value={source?.id ?? ""}
                            onChange={(event) => chooseSource(event.target.value)}
                            className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm">
                            {!source && (
                                <option value="" disabled>
                                    {t("chooseAssignment")}
                                </option>
                            )}
                            {assignments.map((assignment) => (
                                <option key={assignment.id} value={assignment.id}>
                                    {assignment.ministryName}
                                    {" — "}
                                    {line(assignment)}
                                </option>
                            ))}
                        </select>
                    </Field>

                    <div className="space-y-2">
                        <p className="text-sm font-medium">{t("stepKind")}</p>
                        <div className="grid grid-cols-2 gap-2">
                            {KINDS.map(({ kind: option, Icon }) => (
                                <Button
                                    key={option}
                                    type="button"
                                    variant={kind === option ? "secondary" : "outline"}
                                    aria-pressed={kind === option}
                                    className={cn(kind === option && "border-primary ring-1 ring-primary")}
                                    onClick={() => chooseKind(option)}>
                                    <Icon className="mr-1.5 size-4" aria-hidden="true" />
                                    {t(`kind.${option}`)}
                                </Button>
                            ))}
                        </div>
                    </div>

                    <div className="space-y-2">
                        <p className="text-sm font-medium">{kind === "swap" ? t("stepSwapTarget") : t("stepHandoverRecipient")}</p>
                        {!source ? (
                            <PickerNotice>{t("chooseAssignmentFirst")}</PickerNotice>
                        ) : missingId ? (
                            <p className="py-4 text-sm text-muted-foreground">{t("loadingOptions")}</p>
                        ) : options?.blocker ? (
                            <PickerNotice>{t(`blocker.${options.blocker}`)}</PickerNotice>
                        ) : kind === "swap" ? (
                            <SwapTargetPicker targets={options?.swapTargets ?? []} selectedId={targetId} onSelect={setTargetId} />
                        ) : (
                            <HandoverPicker
                                recipients={options?.handoverRecipients ?? []}
                                selectedId={recipientId}
                                onSelect={setRecipientId}
                            />
                        )}
                    </div>
                </div>

                <div className="flex flex-col justify-between gap-5 rounded-xl border bg-card p-5 text-card-foreground">
                    <div className="space-y-5">
                        <div className="space-y-2">
                            <h2 className="text-sm font-semibold">{t("previewTitle")}</h2>
                            {source && recipientName !== undefined ? (
                                <SwapBeforeAfter
                                    requesterName={t("you")}
                                    recipientName={recipientName}
                                    requesterAssignment={source}
                                    targetAssignment={target}
                                />
                            ) : (
                                <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{t("previewEmpty")}</p>
                            )}
                        </div>
                        {target && target.conflicts.length > 0 && <ConflictWarningCallout conflicts={target.conflicts} />}
                        <ReasonField />
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
                        <Button type="button" variant="outline" onClick={close} disabled={sending}>
                            {common("cancel")}
                        </Button>
                        <PendingButton
                            type="submit"
                            pending={sending}
                            pendingLabel={t("sendingRequest")}
                            disabled={options?.blocker !== null || !(target || recipient)}>
                            {t("sendRequest")}
                        </PendingButton>
                    </div>
                </div>
            </form>
        </section>
    );
}
