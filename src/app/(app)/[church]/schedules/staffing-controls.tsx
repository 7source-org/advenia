"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { PendingButton } from "@/components/pending-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { UserAvatar } from "@/components/user-avatar";
import {
    type MoveAssignmentInput,
    type Schedule,
    type ScheduleCandidates,
    type ScheduleKey,
    moveAssignmentSchema,
} from "@/features/schedules/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { focusTitle, sectionTitleOf } from "@/lib/focus-section-title";
import { addAssignmentAction, moveAssignmentAction, removeAssignmentAction, searchSchedulePeopleAction } from "./actions";
import { ConflictBadges, ConflictList, type ConflictDetails } from "./conflict-list";
import { formatPersonContact } from "./format-contact";
import { ReviewedPreviewBody } from "./reviewed-preview-body";
import { useReviewedPreview } from "./use-reviewed-preview";

export type ScheduleControls = { churchId: string; schedule: ScheduleKey; version: string };
type Position = Schedule["positions"][number];
type CandidatesResult = { candidates: ScheduleCandidates; details: ConflictDetails };

/** Remembers which Assignment the user just moved so its Move button takes focus once the row mounts under the new Position. */
const movedAssignments = new Set<string>();

export function AddPerson({
    churchId,
    country,
    schedule,
    positionId,
    positionName,
    version,
}: ScheduleControls & { country: string; positionId: string; positionName: string }) {
    const t = useTranslations("Schedules");
    const call = useServerAction();
    const inputId = useId();
    const [assigningPersonId, setAssigningPersonId] = useState<string | null>(null);
    const assigningRef = useRef(false);

    const reviewed = useReviewedPreview<{ term: string; page: number }, CandidatesResult>({
        initialTarget: { term: "", page: 1 },
        read: ({ term, page }) => call(searchSchedulePeopleAction, churchId, schedule, term, page, positionId),
    });

    const assigning = assigningPersonId !== null;

    function handleOpenChange(next: boolean) {
        if (assigningRef.current) return;
        reviewed.onOpenChange(next);
    }

    async function assign(personId: string) {
        if (assigningRef.current) return;
        assigningRef.current = true;
        setAssigningPersonId(personId);
        try {
            const result = await call(addAssignmentAction, churchId, schedule, { personId, positionId }, version);
            if (!result.ok) return void toastFailure(result);
            reviewed.onOpenChange(false);
            toast.success(t("personAdded"));
        } finally {
            assigningRef.current = false;
            setAssigningPersonId(null);
        }
    }

    const candidates = reviewed.preview?.candidates;

    return (
        <Dialog open={reviewed.open} onOpenChange={handleOpenChange}>
            <DialogTrigger render={<Button variant="outline" aria-label={`${t("addPerson")} ${positionName}`} />}>
                {t("addPerson")}
            </DialogTrigger>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{t("addPersonToPosition", { position: positionName })}</DialogTitle>
                    <DialogDescription>{t("suggestionOrder")}</DialogDescription>
                </DialogHeader>
                <form
                    className="flex items-end gap-2"
                    action={(data) => reviewed.replace({ term: String(data.get("search") ?? ""), page: 1 })}>
                    <Field>
                        <FieldLabel htmlFor={inputId}>{t("searchPeople")}</FieldLabel>
                        <Input
                            id={inputId}
                            name="search"
                            type="search"
                            autoComplete="off"
                            maxLength={200}
                            defaultValue={reviewed.target.term}
                        />
                    </Field>
                    <PendingButton
                        type="submit"
                        variant="outline"
                        pending={reviewed.replacing}
                        pendingLabel={t("searching")}
                        disabled={assigning}>
                        {t("search")}
                    </PendingButton>
                </form>
                <ReviewedPreviewBody
                    state={reviewed.state}
                    announce={(data) => t("candidatesSummary", { count: data.candidates.pagination.total })}
                    onRetry={reviewed.retry}
                    replacingLabel={t("searching")}>
                    {({ candidates: found, details }) =>
                        found.data.length ? (
                            <ul className="divide-y">
                                {found.data.map((person) => {
                                    const contact = formatPersonContact(person, country);
                                    return (
                                        <li key={person.personId} className="flex items-center gap-2 py-2">
                                            <UserAvatar user={{ name: person.name, image: person.photo }} className="size-7" />
                                            <div className="min-w-0 flex-1 break-words">
                                                <p className="flex flex-wrap items-center gap-1">
                                                    <span>{person.name}</span>
                                                    {person.state === "available" && <Badge variant="outline">{t("available")}</Badge>}
                                                    <ConflictBadges conflicts={person.conflicts} />
                                                    {person.serving && <Badge variant="secondary">{t("serving")}</Badge>}
                                                </p>
                                                {contact && <p className="text-sm text-muted-foreground">{contact}</p>}
                                                <ConflictList conflicts={person.conflicts} details={details} />
                                            </div>
                                            <PendingButton
                                                type="button"
                                                size="sm"
                                                pending={assigningPersonId === person.personId}
                                                pendingLabel={t("adding")}
                                                disabled={reviewed.reading || (assigning && assigningPersonId !== person.personId)}
                                                onClick={() => assign(person.personId)}
                                                aria-label={t("addNamedPerson", { name: person.name })}>
                                                {t("add")}
                                            </PendingButton>
                                        </li>
                                    );
                                })}
                            </ul>
                        ) : (
                            <p className="text-sm text-muted-foreground">{t("noCandidates")}</p>
                        )
                    }
                </ReviewedPreviewBody>
                {candidates &&
                    (candidates.pagination.page > 1 ||
                        candidates.pagination.page * candidates.pagination.pageSize < candidates.pagination.total) && (
                        <div className="flex gap-2">
                            {candidates.pagination.page > 1 && (
                                <Button
                                    variant="outline"
                                    disabled={reviewed.reading || assigning}
                                    onClick={() => reviewed.replace({ term: reviewed.target.term, page: candidates.pagination.page - 1 })}>
                                    {t("previousPage")}
                                </Button>
                            )}
                            {candidates.pagination.page * candidates.pagination.pageSize < candidates.pagination.total && (
                                <Button
                                    variant="outline"
                                    disabled={reviewed.reading || assigning}
                                    onClick={() => reviewed.replace({ term: reviewed.target.term, page: candidates.pagination.page + 1 })}>
                                    {t("nextPage")}
                                </Button>
                            )}
                        </div>
                    )}
            </DialogContent>
        </Dialog>
    );
}

export function AssignmentControls({
    churchId,
    schedule,
    version,
    assignmentId,
    personName,
    positionName,
    destinations,
}: ScheduleControls & {
    assignmentId: string;
    personName: string;
    positionName: string;
    destinations: ReadonlyArray<Pick<Position, "positionId" | "name">>;
}) {
    const t = useTranslations("Schedules");
    const validation = useTranslations("Validation");
    const call = useServerAction();
    const inputId = useId();
    const confirm = useConfirmDialog();
    const region = useRef<HTMLDivElement>(null);
    const moveButton = useRef<HTMLButtonElement>(null);
    const removed = useRef(false);
    const [removing, setRemoving] = useState<{ name: string; position: string } | null>(null);
    const items = destinations.map(({ positionId, name }) => ({ value: positionId, label: name ?? t("implicitPosition") }));
    const form = useForm<MoveAssignmentInput>({
        resolver: zodResolver(moveAssignmentSchema(validation)),
        defaultValues: { positionId: items[0]?.value ?? "" },
    });

    // Moving an Assignment unmounts this row from the old Position and mounts it in the new one: restore focus to Move
    useLayoutEffect(() => {
        if (!movedAssignments.delete(assignmentId)) return;
        moveButton.current?.focus();
    }, [assignmentId]);

    // When the Assignment is removed and unmounts with the page refresh, move focus to the Position's heading
    useLayoutEffect(
        () => () => {
            if (!removed.current || !region.current) return;
            const title = sectionTitleOf(region.current);
            queueMicrotask(() => {
                const focused = document.activeElement;
                if (!focused || focused === document.body) focusTitle(title());
            });
        },
        [],
    );

    async function move(values: MoveAssignmentInput) {
        const result = await call(moveAssignmentAction, churchId, schedule, assignmentId, values, version);
        if (result.ok) {
            movedAssignments.add(assignmentId);
            toast.success(t("assignmentMoved"));
        } else {
            toastFailure(result);
        }
    }

    return (
        <div ref={region} className="flex flex-wrap items-end gap-2">
            {items.length > 0 && (
                <form method="post" className="flex flex-wrap items-end gap-2" onSubmit={form.handleSubmit(move)} noValidate>
                    <Controller
                        name="positionId"
                        control={form.control}
                        render={({ field, fieldState }) => (
                            <Field className="w-fit" data-invalid={fieldState.invalid}>
                                <FieldLabel htmlFor={inputId}>{t("moveTo")}</FieldLabel>
                                <Select
                                    items={items}
                                    value={field.value}
                                    onValueChange={field.onChange}
                                    disabled={form.formState.isSubmitting}>
                                    <SelectTrigger
                                        id={inputId}
                                        aria-label={`${t("moveTo")} ${personName}`}
                                        aria-invalid={fieldState.invalid}>
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {items.map(({ value, label }) => (
                                            <SelectItem key={value} value={value}>
                                                {label}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                                <FieldError errors={[fieldState.error]} />
                            </Field>
                        )}
                    />
                    <PendingButton
                        ref={moveButton}
                        type="submit"
                        size="sm"
                        variant="outline"
                        aria-label={`${t("move")} ${personName}`}
                        pending={form.formState.isSubmitting}
                        pendingLabel={t("moving")}>
                        {t("move")}
                    </PendingButton>
                </form>
            )}
            <Button
                variant="outline"
                size="sm"
                aria-label={`${t("remove")} ${personName}`}
                disabled={form.formState.isSubmitting}
                onClick={() => {
                    setRemoving({ name: personName, position: positionName });
                    confirm.show();
                }}>
                {t("remove")}
            </Button>
            <ConfirmDialog
                {...confirm}
                destructive
                title={t("removeAssignmentTitle", { name: removing?.name ?? personName })}
                description={t("removeAssignmentDescription", {
                    name: removing?.name ?? personName,
                    position: removing?.position ?? positionName,
                })}
                confirmLabel={t("remove")}
                finalFocus={() => {
                    if (!removed.current) return true;
                    const title = region.current ? sectionTitleOf(region.current)() : null;
                    if (title) focusTitle(title);
                    return false;
                }}
                onConfirm={async () => {
                    const result = await call(removeAssignmentAction, churchId, schedule, assignmentId, version);
                    if (result.ok) {
                        removed.current = true;
                        toast.success(t("assignmentRemoved"));
                    }
                    return result;
                }}
            />
        </div>
    );
}
