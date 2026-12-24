"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { MoreHorizontalIcon } from "lucide-react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { FormProvider, useForm } from "react-hook-form";
import { toast } from "sonner";
import { ActionFailure } from "@/components/action-failure";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { PendingButton } from "@/components/pending-button";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useFormDialog } from "@/hooks/use-form-dialog";
import {
    type Ministry,
    type MinistryDeletionBlockedDetails,
    type UpdateMinistryFormValues,
    type UpdateMinistryInput,
    ministryDeletionBlockedDetailsSchema,
    updateMinistrySchema,
} from "@/features/ministries/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { deleteMinistryAction, updateMinistryAction } from "./actions";
import { MinistryFormFields } from "./ministry-form-fields";

/** A Ministry as the page sends it: its version (updatedAt) as ISO, sent back to update it safely. */
export type MinistryRow = Pick<Ministry, "id" | "name" | "description" | "icon" | "color"> & { updatedAt: string };

/** A Church administrator's actions on a Ministry card: edit (dialog) and delete (confirmed). */
export function MinistryCardActions({ churchId, churchSlug, ministry }: { churchId: string; churchSlug: string; ministry: MinistryRow }) {
    const t = useTranslations("Ministries");
    const call = useServerAction();
    const edit = useFormDialog();
    const [blocked, setBlocked] = useState<MinistryDeletionBlockedDetails | null>(null);
    const confirmDelete = useConfirmDialog();

    async function remove() {
        const result = await call(deleteMinistryAction, churchId, ministry.id);
        if (result.ok) toast.success(t("deleted", { name: ministry.name }));
        else if (result.code === "MINISTRY_IN_USE") {
            const parsed = ministryDeletionBlockedDetailsSchema.safeParse(result.details);
            if (parsed.success) {
                // What stops it is a dialog of its own, in this one's place
                confirmDelete.onOpenChange(false);
                setBlocked(parsed.data);
            }
        }
        return result;
    }

    return (
        <>
            <DropdownMenu>
                <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label={t("actionsFor", { name: ministry.name })} />}>
                    <MoreHorizontalIcon />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => edit.onOpenChange(true)}>{t("edit")}</DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onClick={confirmDelete.show}>
                        {t("delete")}
                    </DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>
            <Dialog open={edit.open} onOpenChange={edit.onOpenChange}>
                <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
                    <EditMinistryForm key={edit.opening} churchId={churchId} ministry={ministry} onClose={() => edit.onOpenChange(false)} />
                </DialogContent>
            </Dialog>
            <ConfirmDialog
                open={confirmDelete.open}
                onOpenChange={confirmDelete.onOpenChange}
                title={t("deleteTitle", { name: ministry.name })}
                description={t("deleteDescription")}
                confirmLabel={t("deleteConfirm")}
                destructive
                onConfirm={remove}
            />
            <MinistryDeletionBlockedDialog
                churchSlug={churchSlug}
                ministryName={ministry.name}
                details={blocked}
                onClose={() => setBlocked(null)}
            />
        </>
    );
}

function MinistryDeletionBlockedDialog({
    churchSlug,
    ministryName,
    details,
    onClose,
}: {
    churchSlug: string;
    ministryName: string;
    details: MinistryDeletionBlockedDetails | null;
    onClose: () => void;
}) {
    const t = useTranslations("Ministries");
    const format = useFormatter();

    return (
        <Dialog open={details !== null} onOpenChange={(next) => !next && onClose()}>
            <DialogContent showCloseButton={false} className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>{t("deleteBlockedTitle", { name: ministryName })}</DialogTitle>
                    <DialogDescription>{t("deleteBlockedDescription")}</DialogDescription>
                </DialogHeader>
                {details && (
                    <div className="space-y-4 text-sm">
                        {details.totalServices > 0 && (
                            <section className="space-y-2">
                                <h3 className="font-semibold">
                                    {t("deleteBlockedServices", { count: format.number(details.totalServices) })}
                                </h3>
                                <ul className="divide-y rounded-lg border">
                                    {details.services.map((service) => (
                                        <li key={service.id} className="flex items-center justify-between gap-2 px-3 py-2">
                                            <Link
                                                prefetch={false}
                                                href={`/${churchSlug}/services?month=${service.localDate.slice(0, 7)}`}
                                                className="font-medium hover:underline">
                                                {service.name}
                                            </Link>
                                            <span className="shrink-0 text-muted-foreground">
                                                {format.dateTime(new Date(`${service.localDate}T00:00:00Z`), {
                                                    dateStyle: "medium",
                                                    timeZone: "UTC",
                                                })}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                                {details.totalServices > details.services.length && (
                                    <p className="text-xs text-muted-foreground">
                                        {t("deleteBlockedMore", {
                                            count: format.number(details.totalServices - details.services.length),
                                        })}
                                    </p>
                                )}
                            </section>
                        )}
                        {details.totalSeries > 0 && (
                            <section className="space-y-2">
                                <h3 className="font-semibold">{t("deleteBlockedSeries", { count: format.number(details.totalSeries) })}</h3>
                                <ul className="divide-y rounded-lg border">
                                    {details.series.map((series) => (
                                        <li key={series.id} className="flex items-center justify-between gap-2 px-3 py-2">
                                            <Link
                                                prefetch={false}
                                                href={`/${churchSlug}/services#service-series`}
                                                className="font-medium hover:underline">
                                                {series.name}
                                            </Link>
                                            <span className="shrink-0 text-muted-foreground">
                                                {format.dateTime(new Date(Date.UTC(2027, 0, 3 + series.weekday)), {
                                                    weekday: "long",
                                                    timeZone: "UTC",
                                                })}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                                {details.totalSeries > details.series.length && (
                                    <p className="text-xs text-muted-foreground">
                                        {t("deleteBlockedMore", {
                                            count: format.number(details.totalSeries - details.series.length),
                                        })}
                                    </p>
                                )}
                            </section>
                        )}
                    </div>
                )}
                <DialogFooter>
                    <Button type="button" variant="outline" onClick={onClose}>
                        {t("deleteBlockedClose")}
                    </Button>
                    <Link prefetch={false} href={`/${churchSlug}/services`} className={buttonVariants({ variant: "default" })}>
                        {t("deleteBlockedOpenServices")}
                    </Link>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

type EditMinistryFormProps = { churchId: string; ministry: MinistryRow; onClose: () => void };

/** Renames a Ministry and changes its description, icon and colour; refused if someone changed it since the dialog opened. */
function EditMinistryForm({ churchId, ministry: current, onClose }: EditMinistryFormProps) {
    const t = useTranslations("Ministries");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const [ministry] = useState(current);

    const schema = useMemo(() => updateMinistrySchema(tValidation), [tValidation]);
    const form = useForm<UpdateMinistryFormValues, unknown, UpdateMinistryInput>({
        resolver: zodResolver(schema),
        defaultValues: { name: ministry.name, description: ministry.description ?? "", icon: ministry.icon, color: ministry.color },
    });

    async function onSubmit(values: UpdateMinistryInput) {
        const result = await call(updateMinistryAction, churchId, ministry.id, values, ministry.updatedAt);
        if (!result.ok) return applyRefusal(form, result, { MINISTRY_NAME_TAKEN: "name" });
        toast.success(t("updated", { name: values.name ?? ministry.name }));
        onClose();
    }

    return (
        <FormProvider {...form}>
            <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate className="grid gap-4">
                <DialogHeader>
                    <DialogTitle>{t("editTitle")}</DialogTitle>
                    <DialogDescription>{t("editDescription")}</DialogDescription>
                </DialogHeader>
                <MinistryFormFields fallbackColor={ministry.color} />
                <ActionFailure failure={failureOf(form)} />
                <DialogFooter>
                    <PendingButton type="submit" pending={form.formState.isSubmitting} pendingLabel={t("saving")}>
                        {t("save")}
                    </PendingButton>
                </DialogFooter>
            </form>
        </FormProvider>
    );
}
