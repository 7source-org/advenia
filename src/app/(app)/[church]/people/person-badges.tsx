import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import type { PersonView } from "./person-view";

/**
 * A Person's state as badges: Inactive, Guest and, for who may read them, login, Church administrator and the
 * Invitation's state.
 */
export function PersonBadges({ person }: { person: PersonView }) {
    const t = useTranslations("People");
    return (
        <span className="flex flex-wrap gap-1">
            {!person.active && <Badge variant="destructive">{t("badgeInactive")}</Badge>}
            {person.guest && <Badge variant="secondary">{t("badgeGuest")}</Badge>}
            {person.hasLogin && <Badge variant="outline">{t("badgeLogin")}</Badge>}
            {person.churchAdministrator && <Badge>{t("badgeChurchAdministrator")}</Badge>}
            {person.invitation?.state === "pending" && <Badge variant="outline">{t("badgeInvitationPending")}</Badge>}
            {person.invitation?.state === "expired" && <Badge variant="secondary">{t("badgeInvitationExpired")}</Badge>}
            {person.invitation?.state === "declined" && <Badge variant="secondary">{t("badgeInvitationDeclined")}</Badge>}
        </span>
    );
}
