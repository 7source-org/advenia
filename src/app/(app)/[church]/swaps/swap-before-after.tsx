import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import type { AssignmentLine } from "./assignment-line";
import { useAssignmentLine } from "./swap-text";

function Side({ name, confirmed = false, children }: { name: string; confirmed?: boolean; children: ReactNode }) {
    const t = useTranslations("Swaps");
    return (
        <div className="border-t pt-2 first:border-t-0 first:pt-0">
            <div className="flex flex-wrap items-center gap-1.5">
                <p className="min-w-0 font-medium">{name}</p>
                {confirmed && (
                    <Badge variant="secondary" className="text-xs">
                        {t("becomesConfirmed")}
                    </Badge>
                )}
            </div>
            <p className="text-sm text-muted-foreground">{children}</p>
        </div>
    );
}

/** Who serves where before and after a request is accepted. Without a `targetAssignment`, it is a Handover. */
export function SwapBeforeAfter({
    requesterName,
    recipientName,
    requesterAssignment,
    targetAssignment,
}: {
    requesterName: string;
    recipientName: string;
    requesterAssignment: AssignmentLine;
    targetAssignment: AssignmentLine | null;
}) {
    const t = useTranslations("Swaps");
    const line = useAssignmentLine();
    return (
        <div className="@container">
            <div className="grid grid-cols-1 gap-3 break-words @md:grid-cols-2">
                <div className="space-y-2 rounded-lg border bg-muted/30 p-4 text-base">
                    <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t("before")}</p>
                    <Side name={requesterName}>{line(requesterAssignment)}</Side>
                    {targetAssignment && <Side name={recipientName}>{line(targetAssignment)}</Side>}
                </div>
                <div className="space-y-2 rounded-lg border bg-secondary/30 p-4 text-base">
                    <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t("after")}</p>
                    <Side name={recipientName} confirmed>
                        {line(requesterAssignment)}
                    </Side>
                    {targetAssignment ? (
                        <Side name={requesterName} confirmed>
                            {line(targetAssignment)}
                        </Side>
                    ) : (
                        <Side name={requesterName}>{t("leavesAssignment")}</Side>
                    )}
                </div>
            </div>
        </div>
    );
}
