"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useId, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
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
import { addAssignmentAction, moveAssignmentAction, removeAssignmentAction, searchSchedulePeopleAction } from "./actions";
import { ConflictList, type ConflictDetails } from "./conflict-list";
import { formatPersonContact } from "./format-contact";

export type ScheduleControls = { churchId: string; country: string; schedule: ScheduleKey; version: string };
type Position = Schedule["positions"][number];
type Assignment = Position["assignments"][number];

export function AddPerson({ churchId, country, schedule, positionId, version }: ScheduleControls & { positionId: string }) {
    const t = useTranslations("Schedules");
    const inputId = useId();
    const [open, setOpen] = useState(false);
    const [pending, startTransition] = useTransition();
    const [term, setTerm] = useState("");
    const [candidates, setCandidates] = useState<ScheduleCandidates | null>(null);
    const [details, setDetails] = useState<ConflictDetails>({});

    function search(value: string, page = 1) {
        setTerm(value);
        startTransition(async () => {
            const result = await searchSchedulePeopleAction(churchId, schedule, value, page);
            if (!result.ok) return void toast.error(result.error);
            setCandidates(result.data.candidates);
            setDetails(result.data.details);
        });
    }

    function assign(personId: string) {
        startTransition(async () => {
            const result = await addAssignmentAction(churchId, schedule, { personId, positionId }, version);
            if (!result.ok) return void toast.error(result.error);
            setOpen(false);
            toast.success(t("personAdded"));
        });
    }

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                if (pending) return;
                setOpen(next);
                if (next) {
                    setCandidates(null);
                    search("");
                }
            }}>
            <DialogTrigger render={<Button variant="outline" />}>{t("addPerson")}</DialogTrigger>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{t("addPerson")}</DialogTitle>
                    <DialogDescription>{t("suggestionOrder")}</DialogDescription>
                </DialogHeader>
                <form className="flex items-end gap-2" action={(data) => search(String(data.get("search") ?? ""))}>
                    <Field>
                        <FieldLabel htmlFor={inputId}>{t("searchPeople")}</FieldLabel>
                        <Input id={inputId} name="search" maxLength={200} defaultValue={term} />
                    </Field>
                    <Button type="submit" variant="outline" disabled={pending}>
                        {t("search")}
                    </Button>
                </form>
                <div className="max-h-64 overflow-y-auto" aria-busy={pending}>
                    {candidates &&
                        (candidates.data.length ? (
                            <ul className="divide-y">
                                {candidates.data.map((person) => {
                                    const contact = formatPersonContact(person, country);
                                    return (
                                        <li key={person.personId} className="flex items-center gap-2 py-2">
                                            <UserAvatar user={{ name: person.name, image: person.photo }} className="size-7" />
                                            <div className="min-w-0 flex-1 break-words">
                                                <p className="flex flex-wrap items-center gap-1">
                                                    <span>{person.name}</span>
                                                    {person.state === "available" && <Badge variant="outline">{t("available")}</Badge>}
                                                    {person.conflicts.some(({ kind }) => kind === "unavailable") && (
                                                        <Badge variant="destructive">{t("unavailableBadge")}</Badge>
                                                    )}
                                                    {person.conflicts.some(({ kind }) => kind === "assigned") && (
                                                        <Badge variant="destructive">{t("assignedBadge")}</Badge>
                                                    )}
                                                    {person.serving && <Badge variant="secondary">{t("serving")}</Badge>}
                                                </p>
                                                {contact && <p className="text-sm text-muted-foreground">{contact}</p>}
                                                <ConflictList conflicts={person.conflicts} details={details} />
                                            </div>
                                            <Button
                                                type="button"
                                                size="sm"
                                                disabled={pending}
                                                onClick={() => assign(person.personId)}
                                                aria-label={t("addNamedPerson", { name: person.name })}>
                                                {t("add")}
                                            </Button>
                                        </li>
                                    );
                                })}
                            </ul>
                        ) : (
                            <p className="text-sm text-muted-foreground">{t("noCandidates")}</p>
                        ))}
                </div>
                {candidates &&
                    (candidates.pagination.page > 1 ||
                        candidates.pagination.page * candidates.pagination.pageSize < candidates.pagination.total) && (
                        <div className="flex gap-2">
                            {candidates.pagination.page > 1 && (
                                <Button variant="outline" disabled={pending} onClick={() => search(term, candidates.pagination.page - 1)}>
                                    {t("previousPage")}
                                </Button>
                            )}
                            {candidates.pagination.page * candidates.pagination.pageSize < candidates.pagination.total && (
                                <Button variant="outline" disabled={pending} onClick={() => search(term, candidates.pagination.page + 1)}>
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
    assignment,
    destinations,
}: ScheduleControls & { assignment: Assignment; destinations: ReadonlyArray<Pick<Position, "positionId" | "name">> }) {
    const t = useTranslations("Schedules");
    const validation = useTranslations("Validation");
    const inputId = useId();
    const confirm = useConfirmDialog();
    const items = destinations.map(({ positionId, name }) => ({ value: positionId, label: name ?? t("implicitPosition") }));
    const form = useForm<MoveAssignmentInput>({
        resolver: zodResolver(moveAssignmentSchema(validation)),
        defaultValues: { positionId: items[0]?.value ?? "" },
    });

    async function move(values: MoveAssignmentInput) {
        const result = await moveAssignmentAction(churchId, schedule, assignment.id, values, version);
        if (result.ok) toast.success(t("assignmentMoved"));
        else toast.error(result.error);
    }

    return (
        <div className="flex flex-wrap items-end gap-2">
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
                                    <SelectTrigger id={inputId} aria-invalid={fieldState.invalid}>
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
                    <Button type="submit" size="sm" variant="outline" disabled={form.formState.isSubmitting}>
                        {t("move")}
                    </Button>
                </form>
            )}
            <Button variant="outline" size="sm" disabled={form.formState.isSubmitting} onClick={confirm.show}>
                {t("remove")}
            </Button>
            <ConfirmDialog
                {...confirm}
                destructive
                title={t("removeAssignment")}
                confirmLabel={t("remove")}
                onConfirm={async () => {
                    const result = await removeAssignmentAction(churchId, schedule, assignment.id, version);
                    if (result.ok) toast.success(t("assignmentRemoved"));
                    else toast.error(result.error);
                }}
            />
        </div>
    );
}
