import { useFormatter, useTranslations } from "next-intl";
import { formatLocalDate } from "@/components/format-local-date";
import { formatServiceHours } from "@/components/format-service-hours";
import type { SwapParty } from "@/features/swaps/schemas";
import { MyConflictList } from "../schedules/conflict-list";
import type { OwnConflict } from "../schedules/own-conflict";
import type { AssignmentLine } from "./assignment-line";

// The words of a Swap that the queue, the detail and the composer share, on the server and in the browser.

/** Says an Assignment in one line: "Sabbath morning · Jun 2, 2029 · 9:00 AM – 11:00 AM · Operator". */
export function useAssignmentLine() {
    const t = useTranslations("Swaps");
    const services = useTranslations("Services");
    const format = useFormatter();
    return ({ positionName, service }: AssignmentLine) => {
        const date = formatLocalDate(format, service.localDate, "table");
        // The dot stays with the text before it: a second line never starts with one
        return [service.name, date, formatServiceHours(format, services, service), positionName ?? t("defaultPosition")].join("\u00a0· ");
    };
}

/** The name of one side of a request, or why there is none. */
export function usePartyName() {
    const t = useTranslations("Swaps");
    return (party: Pick<SwapParty, "name"> | null, awaitingConsent: boolean) =>
        party?.name ?? (awaitingConsent ? t("nameUnavailable") : t("removedPerson"));
}

/** The reader's own Conflicts with the request: a warning that never blocks. Where it appears later, the caller announces it. */
export function ConflictWarningCallout({ conflicts }: { conflicts: readonly OwnConflict[] }) {
    const t = useTranslations("Swaps");
    return (
        <div className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-4">
            <p className="text-base font-semibold">{t("conflictWarningTitle")}</p>
            <MyConflictList conflicts={conflicts} />
            <p className="text-sm text-muted-foreground">{t("conflictWarningHint")}</p>
        </div>
    );
}
