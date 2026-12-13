import Link from "next/link";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import type { SheetPerson, SheetPosition, UnifiedSchedule } from "@/features/schedules/schemas";

function PersonName({ person, awaitingConsent }: SheetPerson) {
    const t = useTranslations("Schedules");
    if (!person) return <span className="text-muted-foreground italic">{awaitingConsent ? t("nameUnavailable") : t("removedPerson")}</span>;
    return (
        <span className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 font-medium break-words">{person.name}</span>
            {/* Only those who see the name get here: on paper this place is a blank line */}
            {awaitingConsent && <Badge variant="secondary">{t("awaitingConsent")}</Badge>}
        </span>
    );
}

function PositionPeople({ position, name }: { position: SheetPosition; name: string | null }) {
    const t = useTranslations("NoticeBoard");
    return (
        <div className="space-y-1">
            {name && <h3 className="text-sm text-muted-foreground">{name}</h3>}
            <ul className="space-y-1">
                {position.people.map((entry, index) => (
                    <li key={`person-${index}`}>
                        <PersonName {...entry} />
                    </li>
                ))}
                {Array.from({ length: position.vacancies }, (_, index) => (
                    <li key={`open-${index}`} className="text-muted-foreground">
                        {t("open")}
                    </li>
                ))}
            </ul>
        </div>
    );
}

/**
 * One Ministry of the Unified Schedule: its name on a tinted band, leading to its Schedule, then each Position over the
 * people who serve in it and the places still open. Never how anyone responded.
 */
export function UnifiedMinistryCard({ ministry, href }: { ministry: UnifiedSchedule["ministries"][number]; href: string }) {
    const t = useTranslations("Schedules");
    const headingId = `ministry-${ministry.ministryId}`;
    return (
        <section aria-labelledby={headingId} className="overflow-hidden rounded-lg border bg-card text-card-foreground">
            <h2 id={headingId} className="bg-secondary px-4 py-2.5 font-semibold break-words text-secondary-foreground">
                <Link href={href} prefetch={false} className="underline-offset-4 hover:underline">
                    {ministry.name}
                </Link>
            </h2>
            <div className="space-y-3 p-4">
                {ministry.positions.map((position) => (
                    <PositionPeople
                        key={position.positionId}
                        position={position}
                        // The implicit Position says nothing alone; beside others it needs its name
                        name={position.name ?? (ministry.positions.length > 1 ? t("implicitPosition") : null)}
                    />
                ))}
            </div>
        </section>
    );
}
