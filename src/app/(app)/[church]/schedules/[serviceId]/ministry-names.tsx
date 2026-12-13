import type { UnifiedSchedule } from "@/features/schedules/schemas";

/** The Ministries that have not published their Schedule of a Service. */
export function MinistryNames({ ministries }: { ministries: UnifiedSchedule["unpublished"] }) {
    return (
        <ul className="list-disc pl-5">
            {ministries.map(({ ministryId, name }) => (
                <li key={ministryId} className="break-words">
                    {name}
                </li>
            ))}
        </ul>
    );
}
