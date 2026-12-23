"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { useServerAction } from "@/hooks/use-server-action";
import { discardDraftAction, removeScheduleAction } from "./actions";
import type { ScheduleControls } from "./staffing-controls";

type Variant = "discard" | "remove";

const copy = {
    discard: {
        button: "discard",
        title: "discardTitle",
        description: "discardDescription",
        toast: "discarded",
    },
    remove: {
        button: "removeSchedule",
        title: "removeScheduleTitle",
        description: "removeScheduleDescription",
        toast: "scheduleRemoved",
    },
} as const;

function ScheduleRemovalButton({ churchId, schedule, version, variant }: ScheduleControls & { variant: Variant }) {
    const t = useTranslations("Schedules");
    const call = useServerAction();
    const confirm = useConfirmDialog();
    const { button, title, description, toast: toastKey } = copy[variant];
    return (
        <>
            <Button type="button" variant="outline" onClick={confirm.show}>
                {t(button)}
            </Button>
            <ConfirmDialog
                {...confirm}
                title={t(title)}
                description={t(description)}
                confirmLabel={t(button)}
                destructive
                onConfirm={async () => {
                    const result = await call(
                        variant === "discard" ? discardDraftAction : removeScheduleAction,
                        churchId,
                        schedule,
                        version,
                    );
                    if (result.ok) toast.success(t(toastKey));
                    return result;
                }}
            />
        </>
    );
}

export function DiscardDraftButton(props: ScheduleControls) {
    return <ScheduleRemovalButton {...props} variant="discard" />;
}

export function RemoveScheduleButton(props: ScheduleControls) {
    return <ScheduleRemovalButton {...props} variant="remove" />;
}
