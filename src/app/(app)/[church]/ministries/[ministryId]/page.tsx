import { ArrowLeftIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { withMessages } from "@/i18n/area-messages";
import { can } from "@/lib/auth/permissions";
import { AskAssistant } from "../../ask-assistant";
import { MinistryTile } from "../ministry-appearance";
import { currentMinistry } from "./current-ministry";
import { LeadersSection } from "./leaders-section";
import { LeaveMinistry } from "./leave-ministry";
import { MinistryNoteSection } from "./ministry-note-section";
import { PeopleSection } from "./people-section";
import { PositionsSection } from "./positions-section";

type MinistryPageProps = {
    params: Promise<{ church: string; ministryId: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: MinistryPageProps): Promise<Metadata> {
    const { church, ministryId } = await params;
    const { ministry } = await currentMinistry(church, ministryId);
    return { title: ministry.name };
}

/**
 * A Ministry, its leaders and who serves in it, seen by everyone linked to the Church. Once the viewer is known to see it,
 * each section reads its own data, all at the same time.
 */
async function MinistryPage({ params, searchParams }: MinistryPageProps) {
    const { church: slug, ministryId } = await params;
    const context = await currentMinistry(slug, ministryId);
    const { church, ministry } = context;
    const [address, t] = await Promise.all([searchParams, getTranslations("Ministries")]);

    return (
        <>
            <Link
                href={`/${church.slug}/ministries`}
                prefetch={false}
                className={buttonVariants({ variant: "ghost", className: "self-start" })}>
                <ArrowLeftIcon /> {t("backToList")}
            </Link>
            <div className="flex flex-wrap items-start gap-4">
                <MinistryTile icon={ministry.icon} color={ministry.color} />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <h1 className="type-title break-words">{ministry.name}</h1>
                    <div className="flex flex-wrap gap-1">
                        {context.leading && <Badge variant="secondary">{t("youLead")}</Badge>}
                        {context.serving && <Badge variant="secondary">{t("youServe")}</Badge>}
                    </div>
                    {ministry.description && <p className="max-w-prose break-words text-muted-foreground">{ministry.description}</p>}
                </div>
                <AskAssistant context={context} about={{ subject: "ministry", ministryId: ministry.id }} />
                {context.link && (
                    <LeaveMinistry
                        churchId={church.id}
                        ministryId={ministry.id}
                        ministryName={ministry.name}
                        personId={context.link.personId}
                        serving={context.serving}
                    />
                )}
            </div>
            <LeadersSection context={context} searchParams={address} />
            <MinistryNoteSection
                churchId={church.id}
                ministryId={ministry.id}
                note={ministry.note}
                version={ministry.updatedAt.toISOString()}
                canEdit={can(context, "ministry:edit-note")}
            />
            <PositionsSection context={context} searchParams={address} />
            <PeopleSection context={context} searchParams={address} />
            <WelcomePhrase subject="ministries" />
        </>
    );
}

export default withMessages("(app)/[church]/ministries/[ministryId]/page", MinistryPage);
