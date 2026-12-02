import { getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import type { Schedule } from "@/features/schedules/schemas";
import { formatPersonContact } from "./format-contact";
import { AssignmentControls, type ScheduleControls } from "./staffing-controls";

type Position = Schedule["positions"][number];

export async function AssignmentList({
    assignments,
    country,
    controls,
    destinations,
}: {
    assignments: Position["assignments"];
    country: string;
    controls?: ScheduleControls;
    destinations: ReadonlyArray<Pick<Position, "positionId" | "name">>;
}) {
    if (!assignments.length) return null;
    const t = await getTranslations("Schedules");

    return (
        <ul className="divide-y">
            {assignments.map((assignment) => {
                const contact = assignment.person ? formatPersonContact(assignment.person, country) : "";
                return (
                    <li key={assignment.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                        <div className="min-w-0 break-words">
                            <p className="font-medium">{assignment.person?.name ?? t("removedPerson")}</p>
                            {assignment.awaitingConsent && <Badge variant="secondary">{t("awaitingConsent")}</Badge>}
                            {contact && <p className="text-sm text-muted-foreground">{contact}</p>}
                        </div>
                        {controls && (
                            <AssignmentControls
                                key={`${controls.version}:${destinations.map(({ positionId }) => positionId).join(",")}`}
                                {...controls}
                                assignment={assignment}
                                destinations={destinations}
                            />
                        )}
                    </li>
                );
            })}
        </ul>
    );
}
