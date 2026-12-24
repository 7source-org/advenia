"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { HandoverRecipient, SwapTarget } from "./composer-data";
import { useAssignmentLine } from "./swap-text";

function OptionCard({ selected, onSelect, children }: { selected: boolean; onSelect: () => void; children: ReactNode }) {
    return (
        <button
            type="button"
            aria-pressed={selected}
            onClick={onSelect}
            className={cn(
                "w-full rounded-lg border p-3 text-left text-sm transition",
                selected ? "border-primary bg-secondary/50 ring-1 ring-primary" : "hover:bg-muted/40",
            )}>
            {children}
        </button>
    );
}

/** The colleagues' Assignments one of the person's own can be swapped for. */
export function SwapTargetPicker({
    targets,
    selectedId,
    onSelect,
}: {
    targets: readonly SwapTarget[];
    selectedId: string | null;
    onSelect: (assignmentId: string) => void;
}) {
    const t = useTranslations("Swaps");
    const line = useAssignmentLine();
    if (targets.length === 0) return <PickerNotice>{t("noSwapTargets")}</PickerNotice>;
    return (
        <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
            {targets.map((target) => (
                <OptionCard
                    key={target.assignmentId}
                    selected={target.assignmentId === selectedId}
                    onSelect={() => onSelect(target.assignmentId)}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-semibold">{target.personName}</p>
                        {target.conflicts.length > 0 && <Badge variant="destructive">{t("conflictBadge")}</Badge>}
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">{line(target)}</p>
                </OptionCard>
            ))}
        </div>
    );
}

/** The colleagues who can take one of the person's Assignments. */
export function HandoverPicker({
    recipients,
    selectedId,
    onSelect,
}: {
    recipients: readonly HandoverRecipient[];
    selectedId: string | null;
    onSelect: (personId: string) => void;
}) {
    const t = useTranslations("Swaps");
    if (recipients.length === 0) return <PickerNotice>{t("noHandoverRecipients")}</PickerNotice>;
    return (
        <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
            {recipients.map(({ personId, name }) => (
                <OptionCard key={personId} selected={personId === selectedId} onSelect={() => onSelect(personId)}>
                    <p className="font-semibold">{name}</p>
                </OptionCard>
            ))}
        </div>
    );
}

/** Why there is nothing to pick. */
export function PickerNotice({ children }: { children: ReactNode }) {
    return <p className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">{children}</p>;
}
