"use client";

import { useId, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { UserAvatar } from "@/components/user-avatar";
import type { Schedule, ScheduleCandidates, ScheduleKey } from "@/features/schedules/schemas";
import { addAssignmentAction, moveAssignmentAction, removeAssignmentAction, searchSchedulePeopleAction } from "./actions";

export type ScheduleControls = { churchId: string; schedule: ScheduleKey; version: string };
type Position = Schedule["positions"][number];
type Assignment = Position["assignments"][number];

export function AddPerson({ churchId, schedule, positionId, version }: ScheduleControls & { positionId: string }) {
    const t = useTranslations("Schedules");
    const inputId = useId();
    const [open, setOpen] = useState(false);
    const [pending, startTransition] = useTransition();
    const [term, setTerm] = useState("");
    const [candidates, setCandidates] = useState<ScheduleCandidates | null>(null);

    function search(value: string, page = 1) {
        setTerm(value);
        startTransition(async () => {
            const result = await searchSchedulePeopleAction(churchId, schedule, value, page);
            if (result.ok) setCandidates(result.data);
            else toast.error(result.error);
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
                                {candidates.data.map((person) => (
                                    <li key={person.personId} className="flex items-center gap-2 py-2">
                                        <UserAvatar user={{ name: person.name, image: person.photo }} className="size-7" />
                                        <div className="min-w-0 flex-1 break-words">
                                            <p>
                                                {person.name} {person.serving && <Badge variant="secondary">{t("serving")}</Badge>}
                                            </p>
                                            {(person.email || person.phone) && (
                                                <p className="text-sm text-muted-foreground">
                                                    {[person.email, person.phone].filter(Boolean).join(" · ")}
                                                </p>
                                            )}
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
                                ))}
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
    const inputId = useId();
    const confirm = useConfirmDialog();
    const [pending, startTransition] = useTransition();

    return (
        <div className="flex flex-wrap items-end gap-2">
            {destinations.length > 0 && (
                <form
                    className="flex flex-wrap items-end gap-2"
                    action={(data) =>
                        startTransition(async () => {
                            const positionId = String(data.get("positionId") ?? "");
                            const result = await moveAssignmentAction(churchId, schedule, assignment.id, { positionId }, version);
                            if (result.ok) toast.success(t("assignmentMoved"));
                            else toast.error(result.error);
                        })
                    }>
                    <Field>
                        <FieldLabel htmlFor={inputId}>{t("moveTo")}</FieldLabel>
                        <select id={inputId} name="positionId" className="h-9 rounded-md border bg-background px-2 text-sm">
                            {destinations.map(({ positionId, name }) => (
                                <option key={positionId} value={positionId}>
                                    {name ?? t("implicitPosition")}
                                </option>
                            ))}
                        </select>
                    </Field>
                    <Button type="submit" size="sm" variant="outline" disabled={pending}>
                        {t("move")}
                    </Button>
                </form>
            )}
            <Button variant="outline" size="sm" disabled={pending} onClick={confirm.show}>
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
