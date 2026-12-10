import { CheckCircle2Icon, ClockIcon, ShieldAlertIcon, UnplugIcon, UsersIcon } from "lucide-react";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";
import type { HomeChurchAttention } from "@/features/home/schemas";
import type { DataProtectionContact } from "@/features/privacy/schemas";
import { MinistryTile } from "./ministries/ministry-appearance";
import { PrivacySetupCard } from "./privacy-setup-card";

type HomeChurchAttentionProps = {
    church: { id: string; slug: string; name: string; country: string; version: string };
    contact: DataProtectionContact | null;
    administrator: { name: string; email: string };
    attention: HomeChurchAttention;
};

/**
 * Variant C unified Church attention Action Queue card for Church administrators on active Churches:
 * divided rows for Privacy notice setup, timePending Services (uncapped), leaderless active Ministries,
 * and active Persons awaiting Consent, or a calm single-line "all caught up" card when all four are clear.
 */
export async function HomeChurchAttention({ church, contact, administrator, attention }: HomeChurchAttentionProps) {
    const [t, format] = await Promise.all([getTranslations("ChurchHome"), getFormatter()]);

    const hasPrivacySetup = attention.privacySetupNeeded;
    const hasTimePending = attention.timePendingServices.items.length > 0;
    const hasLeaderless = attention.leaderlessMinistries.items.length > 0;
    const hasConsentPending = attention.consentPendingCount !== null && attention.consentPendingCount > 0;
    const disconnectedSince = attention.whatsAppDisconnectedSince;
    const hasAny = hasPrivacySetup || hasTimePending || hasLeaderless || hasConsentPending || !!disconnectedSince;

    return (
        <section aria-labelledby="home-church-attention" className="space-y-3">
            <h2 id="home-church-attention" className="type-heading">
                {t("churchAttentionTitle")}
            </h2>

            {!hasAny ? (
                <div className="flex items-center gap-3 rounded-2xl border bg-card px-6 py-4 text-sm text-muted-foreground shadow-xs">
                    <CheckCircle2Icon className="size-4 shrink-0 text-primary" aria-hidden="true" />
                    <span>{t("churchAttentionAllCaughtUp")}</span>
                </div>
            ) : (
                <div className="divide-y overflow-hidden rounded-2xl border bg-card text-card-foreground shadow-xs">
                    {disconnectedSince && (
                        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
                            <div className="flex items-center gap-2 text-sm font-medium">
                                <UnplugIcon className="size-4 shrink-0 text-primary" aria-hidden="true" />
                                <span>
                                    {t("churchAttentionWhatsAppDisconnected", {
                                        date: format.dateTime(disconnectedSince, {
                                            day: "numeric",
                                            month: "long",
                                            hour: "2-digit",
                                            minute: "2-digit",
                                        }),
                                    })}
                                </span>
                            </div>
                            <Link
                                href={`/${church.slug}/settings`}
                                prefetch={false}
                                className={buttonVariants({ variant: "outline", size: "sm" })}>
                                {t("churchAttentionReconnectWhatsApp")}
                            </Link>
                        </div>
                    )}

                    {hasPrivacySetup && (
                        <div>
                            <PrivacySetupCard
                                church={{ id: church.id, name: church.name, country: church.country, version: church.version }}
                                noticeHref={`/${church.slug}/privacy-notice`}
                                contact={contact}
                                administrator={administrator}
                            />
                        </div>
                    )}

                    {hasTimePending && (
                        <div className="space-y-3 px-6 py-4">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2 text-sm font-medium">
                                    <ClockIcon className="size-4 shrink-0 text-primary" aria-hidden="true" />
                                    <span>{t("churchAttentionTimePendingTitle", { count: attention.timePendingServices.total })}</span>
                                </div>
                                {attention.timePendingServices.hasMore && (
                                    <Link
                                        href={`/${church.slug}/services`}
                                        prefetch={false}
                                        className={buttonVariants({ variant: "ghost", size: "sm" })}>
                                        {t("churchAttentionViewAllServices")}
                                    </Link>
                                )}
                            </div>
                            <ul className="flex flex-wrap gap-2">
                                {attention.timePendingServices.items.map((service) => (
                                    <li key={service.id}>
                                        <Link
                                            href={`/${church.slug}/services?month=${service.localDate.slice(0, 7)}`}
                                            prefetch={false}
                                            className={buttonVariants({ variant: "outline", size: "sm" })}>
                                            <span>{service.name}</span>
                                            <span className="text-muted-foreground">
                                                {format.dateTime(new Date(`${service.localDate}T00:00:00Z`), {
                                                    dateStyle: "medium",
                                                    timeZone: "UTC",
                                                })}
                                            </span>
                                        </Link>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}

                    {hasLeaderless && (
                        <div className="space-y-3 px-6 py-4">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2 text-sm font-medium">
                                    <UsersIcon className="size-4 shrink-0 text-primary" aria-hidden="true" />
                                    <span>{t("churchAttentionLeaderlessTitle", { count: attention.leaderlessMinistries.total })}</span>
                                </div>
                                {attention.leaderlessMinistries.hasMore && (
                                    <Link
                                        href={`/${church.slug}/ministries`}
                                        prefetch={false}
                                        className={buttonVariants({ variant: "ghost", size: "sm" })}>
                                        {t("churchAttentionViewAllMinistries")}
                                    </Link>
                                )}
                            </div>
                            <ul className="flex flex-wrap gap-2">
                                {attention.leaderlessMinistries.items.map((ministry) => (
                                    <li key={ministry.id}>
                                        <Link
                                            href={`/${church.slug}/ministries/${ministry.id}`}
                                            prefetch={false}
                                            className="inline-flex items-center gap-2 rounded-lg border bg-background px-3 py-1.5 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground">
                                            <MinistryTile icon={ministry.icon} color={ministry.color} size="sm" />
                                            <span>{ministry.name}</span>
                                        </Link>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}

                    {hasConsentPending && attention.consentPendingCount !== null && (
                        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
                            <div className="flex items-center gap-2 text-sm font-medium">
                                <ShieldAlertIcon className="size-4 shrink-0 text-primary" aria-hidden="true" />
                                <span>{t("churchAttentionConsentPending", { count: attention.consentPendingCount })}</span>
                            </div>
                            <Link
                                href={`/${church.slug}/people?filter=consent-pending`}
                                prefetch={false}
                                className={buttonVariants({ variant: "outline", size: "sm" })}>
                                {t("churchAttentionReviewPeople")}
                            </Link>
                        </div>
                    )}
                </div>
            )}
        </section>
    );
}
