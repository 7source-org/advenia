"use client";

import { ArrowLeftIcon, ArrowLeftRightIcon, ForwardIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { LoadFailed, NothingYet } from "@/components/empty-state";
import { PendingButton } from "@/components/pending-button";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { SWAP_REASON_MAX_LENGTH } from "@/features/swaps/constants";
import type { CreateSwapInput, SwapKind } from "@/features/swaps/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { cn } from "@/lib/utils";
import { createSwapAction, loadSwapOptionsAction } from "./actions";
import type { ComposerData, ComposerOptions, OwnAssignment } from "./composer-data";
import { SwapBeforeAfter } from "./swap-before-after";
import { HandoverPicker, PickerNotice, SwapTargetPicker } from "./swap-pickers";
import { ConflictWarningCallout, useAssignmentLine } from "./swap-text";

const KINDS = [
    { kind: "swap", Icon: ArrowLeftRightIcon },
    { kind: "handover", Icon: ForwardIcon },
] as const;

/**
 * Keeps its own text, read from the form on sending, so typing renders nothing else. It also asks before the text is lost:
 * whatever leaves the composer is a link.
 */
function ReasonField({ sent }: { sent: boolean }) {
    const t = useTranslations("Swaps");
    const id = useId();
    const [reason, setReason] = useState("");
    const { question } = useUnsavedChanges(reason.trim() !== "" && !sent);
    return (
        <Field>
            <div className="flex items-center justify-between gap-2">
                <FieldLabel htmlFor={id}>{t("reasonOptional")}</FieldLabel>
                <span id={`${id}-counter`} className="text-xs text-muted-foreground tabular-nums">
                    {t("reasonCounter", { count: reason.length, max: SWAP_REASON_MAX_LENGTH })}
                </span>
            </div>
            <Textarea
                id={id}
                name="reason"
                autoComplete="off"
                aria-describedby={`${id}-counter ${id}-hint`}
                value={reason}
                maxLength={SWAP_REASON_MAX_LENGTH}
                rows={3}
                placeholder={t("reasonPlaceholder")}
                onChange={(event) => setReason(event.target.value)}
            />
            <FieldDescription id={`${id}-hint`}>{t("reasonPrivacyHint")}</FieldDescription>
            {question}
        </Field>
    );
}

/** One of the person's own Assignments, on two lines: its Service, date, hours and Position do not fit in one. */
function AssignmentOption({ assignment }: { assignment: OwnAssignment }) {
    const line = useAssignmentLine();
    return (
        <span className="flex min-w-0 flex-col text-left whitespace-normal">
            <span className="font-medium">{assignment.ministryName}</span>
            <span className="text-sm text-muted-foreground">{line(assignment)}</span>
        </span>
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
    const id = useId();
    const noticeId = `${id}-notice`;
    const missingAssignmentId = `${id}-missing-assignment`;
    const assignmentField = useRef<HTMLButtonElement>(null);
    const colleagueStep = useRef<HTMLDivElement>(null);
    const { assignments } = initial;

    const [sourceId, setSourceId] = useState(initial.assignmentId);
    const [kind, setKind] = useState<SwapKind>(initial.kind);
    /** What was last read, and for which Assignment: the options, or why they could not be read */
    const [read, setRead] = useState<{ assignmentId: string; data?: ComposerOptions; failure?: { error: string; code?: string } } | null>(
        initial.options && { assignmentId: initial.options.assignmentId, data: initial.options },
    );
    const [targetId, setTargetId] = useState(initial.targetAssignmentId);
    const [recipientId, setRecipientId] = useState<string | null>(null);
    /** Sent with something missing: each step says what it lacks */
    const [incomplete, setIncomplete] = useState(false);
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
            setRead({ assignmentId: missingId, ...(result.ok ? { data: result.data } : { failure: result }) });
        });
        return () => {
            cancelled = true;
        };
    }, [call, churchId, missingId]);

    const target = (kind === "swap" && options?.swapTargets.find(({ assignmentId }) => assignmentId === targetId)) || null;
    const recipient = (kind === "handover" && options?.handoverRecipients.find(({ personId }) => personId === recipientId)) || null;
    const candidates = kind === "swap" ? options?.swapTargets : options?.handoverRecipients;
    // With nobody to choose, the step already says why
    const colleagueMissing = incomplete && Boolean(candidates?.length) && !target && !recipient;
    const recipientName = target?.personName ?? recipient?.name;
    // Sending the request takes the Assignment out of the list, which is no news to whoever is sending it.
    const sourceUnavailable = sourceId !== null && !source && !sending;
    const targetUnavailable =
        kind === "swap" && targetId !== null && !target && !sending && (sourceId === null || options?.blocker === null);

    function chooseSource(assignmentId: string) {
        setSourceId(assignmentId);
        if (!initial.targetAssignmentId) setTargetId(null);
        setRecipientId(null);
        setIncomplete(false);
    }

    function chooseKind(next: SwapKind) {
        setKind(next);
        if (next === "swap") setRecipientId(null);
        else setTargetId(null);
        setIncomplete(false);
    }

    function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (sending) return;
        if (!source || !options || !(target || recipient)) {
            // On the page before the focus gets there, so that it is read out
            flushSync(() => setIncomplete(true));
            (source ? colleagueStep : assignmentField).current?.focus();
            return;
        }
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

    // Links, so that a typed reason is asked about; in place of the composer in the history, which Back would reopen empty
    const listLink = { href: `/${churchSlug}/swaps`, replace: true, prefetch: false, className: buttonVariants({ variant: "outline" }) };

    const header = (
        <>
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1">
                    <h1 className="type-title">{t("composerTitle")}</h1>
                    <p className="text-sm text-muted-foreground">{t("composerDescription")}</p>
                </div>
                <Link {...listLink}>
                    <ArrowLeftIcon className="mr-1.5 size-4" aria-hidden="true" />
                    {t("backToList")}
                </Link>
            </div>
            {(sourceUnavailable || targetUnavailable) && (
                <p role="status" className="rounded-lg border bg-muted/40 p-3 text-base">
                    {sourceUnavailable ? t("assignmentUnavailable") : t("targetUnavailable")}
                </p>
            )}
        </>
    );

    if (assignments.length === 0 && !sending) {
        return (
            <section className="space-y-6">
                {header}
                <NothingYet hint={t("nothingToOfferHint")} className="rounded-xl border bg-card">
                    {t("nothingToOffer")}
                </NothingYet>
            </section>
        );
    }

    return (
        <section className="space-y-6">
            {header}
            <form method="post" onSubmit={handleSubmit} className="grid gap-6 lg:grid-cols-2">
                <div className="space-y-5 rounded-xl border bg-card p-5 text-card-foreground">
                    <Field data-invalid={incomplete && !source}>
                        <FieldLabel htmlFor={`${id}-assignment`}>{t("stepAssignment")}</FieldLabel>
                        <Select
                            items={assignments.map((assignment) => ({
                                value: assignment.id,
                                label: <AssignmentOption assignment={assignment} />,
                            }))}
                            value={source?.id ?? null}
                            onValueChange={(assignmentId) => assignmentId && chooseSource(assignmentId)}>
                            <SelectTrigger
                                ref={assignmentField}
                                id={`${id}-assignment`}
                                aria-invalid={incomplete && !source}
                                aria-describedby={incomplete && !source ? missingAssignmentId : undefined}
                                className="w-full data-[size=default]:h-auto data-[size=default]:min-h-9 *:data-[slot=select-value]:line-clamp-none">
                                <SelectValue placeholder={t("chooseAssignment")} />
                            </SelectTrigger>
                            <SelectContent>
                                {assignments.map((assignment) => (
                                    <SelectItem key={assignment.id} value={assignment.id}>
                                        <AssignmentOption assignment={assignment} />
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        {incomplete && !source && (
                            <FieldError id={missingAssignmentId} role={undefined}>
                                {t("assignmentMissing")}
                            </FieldError>
                        )}
                    </Field>

                    <div role="group" aria-labelledby={`${id}-kind`} className="space-y-2">
                        <p id={`${id}-kind`} className="text-base font-medium">
                            {t("stepKind")}
                        </p>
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

                    <div
                        ref={colleagueStep}
                        role="group"
                        tabIndex={-1}
                        aria-labelledby={`${id}-colleague`}
                        aria-describedby={candidates?.length && !colleagueMissing ? undefined : noticeId}
                        className="space-y-2 rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                        <p id={`${id}-colleague`} className="text-base font-medium">
                            {kind === "swap" ? t("stepSwapTarget") : t("stepHandoverRecipient")}
                        </p>
                        {colleagueMissing && (
                            <FieldError id={noticeId} role={undefined}>
                                {t("colleagueMissing")}
                            </FieldError>
                        )}
                        {!source ? (
                            <PickerNotice id={noticeId}>{t("chooseAssignmentFirst")}</PickerNotice>
                        ) : missingId ? (
                            <p id={noticeId} role="status" className="py-4 text-sm text-muted-foreground">
                                {t("loadingOptions")}
                            </p>
                        ) : read?.failure ? (
                            <LoadFailed
                                id={noticeId}
                                className="rounded-lg border border-dashed"
                                failure={read.failure}
                                onRetry={() => {
                                    colleagueStep.current?.focus();
                                    setRead(null);
                                }}
                            />
                        ) : options?.blocker ? (
                            <PickerNotice id={noticeId}>{t(`blocker.${options.blocker}`)}</PickerNotice>
                        ) : !candidates?.length ? (
                            <NothingYet
                                id={noticeId}
                                className="rounded-lg border border-dashed"
                                hint={kind === "swap" ? t("noSwapTargetsHint") : t("noHandoverRecipientsHint")}>
                                {kind === "swap" ? t("noSwapTargets") : t("noHandoverRecipients")}
                            </NothingYet>
                        ) : kind === "swap" ? (
                            <SwapTargetPicker targets={options!.swapTargets} selectedId={targetId} onSelect={setTargetId} />
                        ) : (
                            <HandoverPicker recipients={options!.handoverRecipients} selectedId={recipientId} onSelect={setRecipientId} />
                        )}
                    </div>
                </div>

                <div className="flex flex-col justify-between gap-5 rounded-xl border bg-card p-5 text-card-foreground">
                    <div className="space-y-5">
                        <div className="space-y-2">
                            <h2 className="text-base font-semibold">{t("previewTitle")}</h2>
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
                        {target && target.conflicts.length > 0 && (
                            <div role="status">
                                <ConflictWarningCallout conflicts={target.conflicts} />
                            </div>
                        )}
                        <ReasonField sent={sent} />
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
                        {sending ? (
                            <Button type="button" variant="outline" disabled>
                                {common("cancel")}
                            </Button>
                        ) : (
                            <Link {...listLink}>{common("cancel")}</Link>
                        )}
                        <PendingButton type="submit" pending={sending} pendingLabel={t("sendingRequest")}>
                            {t("sendRequest")}
                        </PendingButton>
                    </div>
                </div>
            </form>
        </section>
    );
}
