import { useFormatter, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { type PersonStatus, invitationText } from "./person-view";

/** Colour beside the words: given, waiting for the person, or said no. Never asked is a plain fact. */
const CONSENT_VARIANTS = {
    notRequested: "outline",
    pending: "warning",
    expired: "warning",
    given: "success",
    refused: "destructive",
    revoked: "destructive",
} as const;

/** Where the Person's consent stands. */
export function ConsentBadge({ person }: { person: Pick<PersonStatus, "consent"> }) {
    const t = useTranslations("Consent");
    return person.consent && <Badge variant={CONSENT_VARIANTS[person.consent.state]}>{t(`states.${person.consent.state}`)}</Badge>;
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
                <Badge variant="warning">{t("removalOn", { date: format.dateTime(new Date(person.removalDate), "text") })}</Badge>
            )}
            {person.minor && <Badge variant="secondary">{t("minor")}</Badge>}
            <ConsentBadge person={person} />
            {!person.active && <Badge variant="destructive">{t("badgeInactive")}</Badge>}
            {person.guest && <Badge variant="secondary">{t("badgeGuest")}</Badge>}
            {person.hasLogin && <Badge variant="outline">{t("badgeLogin")}</Badge>}
            {person.churchAdministrator && <Badge variant="secondary">{t("badgeChurchAdministrator")}</Badge>}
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
