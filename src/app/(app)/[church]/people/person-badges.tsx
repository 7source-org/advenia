import { useFormatter, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { type PersonStatus, invitationText } from "./person-view";

/** Where the Person's consent stands. */
export function ConsentBadge({ person }: { person: Pick<PersonStatus, "consent"> }) {
    const t = useTranslations("Consent");
    return person.consent && <Badge variant="outline">{t(`states.${person.consent.state}`)}</Badge>;
}

/**
 * A Person's state as badges: Inactive, Guest and, for who may read them, login, Church administrator, the
 * Invitation's state and how many Unavailabilities hold for them.
 */
export function PersonBadges({ person }: { person: PersonStatus }) {
    const format = useFormatter();
    const t = useTranslations("People");
    return (
        <span className="flex flex-wrap gap-1">
            {person.removalDate && (
                <Badge variant="outline">{t("removalOn", { date: format.dateTime(new Date(person.removalDate), "text") })}</Badge>
            )}
            {person.minor && <Badge variant="secondary">{t("minor")}</Badge>}
            <ConsentBadge person={person} />
            {!person.active && <Badge variant="destructive">{t("badgeInactive")}</Badge>}
            {person.guest && <Badge variant="secondary">{t("badgeGuest")}</Badge>}
            {person.hasLogin && <Badge variant="outline">{t("badgeLogin")}</Badge>}
            {person.churchAdministrator && <Badge>{t("badgeChurchAdministrator")}</Badge>}
            {!!person.unavailabilityCount && (
                <Badge variant="outline">{t("unavailabilityCount", { count: person.unavailabilityCount })}</Badge>
            )}
            {person.invitation && (
                <Badge variant={person.invitation.state === "pending" && person.invitation.sentAt ? "outline" : "secondary"}>
                    {t(invitationText(person.invitation).badge)}
                </Badge>
            )}
        </span>
    );
}
