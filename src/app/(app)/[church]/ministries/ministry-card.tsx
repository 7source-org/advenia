import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { UserAvatar } from "@/components/user-avatar";
import type { MinistryListItem } from "@/features/ministries/schemas";
import { MinistryTile } from "./ministry-appearance";

type MinistryCardProps = {
    ministry: Pick<MinistryListItem, "name" | "description" | "icon" | "color" | "leaders" | "leading">;
    /** The Ministry's page (its leaders) */
    href: string;
    /** What the viewer may do with it (shown only to those who may) */
    actions?: ReactNode;
};

/**
 * The design system's MinistryCard: the Ministry's tile in its colour, its name (a link to its page), description and
 * leaders by name and photo, marked when the viewer leads it.
 */
export function MinistryCard({ ministry, href, actions }: MinistryCardProps) {
    const t = useTranslations("Ministries");
    return (
        <Card className="h-full flex-row items-start gap-4 px-4">
            <MinistryTile icon={ministry.icon} color={ministry.color} />
            <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="flex flex-col gap-1">
                    <h2 className="text-lg font-semibold break-words">
                        <Link href={href} prefetch={false} className="hover:underline focus-visible:underline">
                            {ministry.name}
                        </Link>
                    </h2>
                    {ministry.leading && (
                        <Badge variant="secondary" className="self-start">
                            {t("youLead")}
                        </Badge>
                    )}
                    {ministry.description && <p className="text-sm break-words text-muted-foreground">{ministry.description}</p>}
                </div>
                <MinistryLeadersSummary leaders={ministry.leaders} />
            </div>
            {actions && <div className="-mt-1 -mr-2 shrink-0">{actions}</div>}
        </Card>
    );
}

/** The leaders' faces and names, or that the Ministry has none yet. */
function MinistryLeadersSummary({ leaders }: { leaders: MinistryListItem["leaders"] }) {
    const t = useTranslations("Ministries");
    const tPeople = useTranslations("People");
    if (leaders.length === 0) return <p className="text-sm text-muted-foreground">{t("noLeader")}</p>;
    return (
        <div className="flex items-center gap-2">
            <div className="flex -space-x-2" aria-hidden="true">
                {leaders.slice(0, 3).map((leader) => (
                    <UserAvatar
                        key={leader.personId}
                        user={{ name: leader.name, image: leader.photo }}
                        className="size-7 ring-2 ring-card"
                    />
                ))}
            </div>
            <div className="min-w-0 text-sm break-words">
                <ul aria-label={t("leadersTitle")} className="flex flex-wrap gap-x-2 gap-y-1">
                    {leaders.map((leader) => (
                        <li key={leader.personId} className="inline-flex max-w-full flex-wrap items-center gap-1">
                            <span className="min-w-0 break-words">{leader.name}</span>
                            {leader.minor && <Badge variant="secondary">{tPeople("minor")}</Badge>}
                        </li>
                    ))}
                </ul>
            </div>
        </div>
    );
}
