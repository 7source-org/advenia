import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { WelcomePhrase } from "@/components/welcome-phrase";
import type { ChurchContext } from "@/features/churches/service";
import { homeSectionsOf } from "@/features/home/service";
import { withMessages } from "@/i18n/area-messages";
import { requireSession } from "@/lib/auth";
import { currentChurch } from "./current-church";
import { HomeSectionBoundary } from "./home-section-boundary";
import {
    ChurchAttentionSection,
    HomeSectionSkeleton,
    MinistryAttentionSection,
    NextServiceSection,
    PendingSummary,
    PersonalSection,
    asksForConsent,
} from "./home-sections";

type ChurchPageProps = {
    params: Promise<{ church: string }>;
};

export async function generateMetadata({ params }: ChurchPageProps): Promise<Metadata> {
    const { church } = await currentChurch((await params).church);
    return { title: church.name };
}

/** Nothing of ours or of Scripture beside the Consent question: the choice is free */
async function PhraseWithoutQuestion({ context }: { context: ChurchContext }) {
    return (await asksForConsent(context)) ? null : <WelcomePhrase subject="home" />;
}

/**
 * Unified Church Home: Variant C ("Foco e Ritmo") single-column surface layout. The header is sent at once, then the reader's
 * own part, then the rest, each as it is ready (`home-sections.tsx`); a part that fails leaves the others in place. An unknown
 * Church is decided before any of it, so it still answers 404.
 */
async function ChurchHomePage({ params }: ChurchPageProps) {
    const context = await currentChurch((await params).church);
    const [t, { user }] = await Promise.all([getTranslations("ChurchHome"), requireSession()]);
    const { church } = context;
    const sections = homeSectionsOf(context);

    return (
        <>
            <div className="mx-auto flex w-full max-w-5xl flex-col gap-8">
                <header className="flex flex-wrap items-center justify-between gap-4">
                    <div className="space-y-0.5">
                        <h1 className="text-xs font-semibold tracking-wider text-primary uppercase">{church.name}</h1>
                        <p className="type-title">{t("greeting", { name: user.name })}</p>
                    </div>
                    {sections.personal && (
                        <Suspense>
                            <PendingSummary context={context} />
                        </Suspense>
                    )}
                </header>

                {sections.personal && (
                    <Suspense fallback={<HomeSectionSkeleton />}>
                        <HomeSectionBoundary title={t("personalTitle")} titleId="upcoming-assignments">
                            <PersonalSection context={context} />
                        </HomeSectionBoundary>
                    </Suspense>
                )}

                <Suspense fallback={<HomeSectionSkeleton />}>
                    <HomeSectionBoundary title={t("nextServiceEyebrow")} titleId="home-next-service">
                        <NextServiceSection context={context} />
                    </HomeSectionBoundary>
                    {sections.churchAttention && (
                        <HomeSectionBoundary title={t("churchAttentionTitle")} titleId="home-church-attention">
                            <ChurchAttentionSection context={context} administrator={{ name: user.name, email: user.email }} />
                        </HomeSectionBoundary>
                    )}
                    {sections.ministryAttention && (
                        <HomeSectionBoundary title={t("ministryAttention.title")} titleId="home-ministry-attention">
                            <MinistryAttentionSection context={context} />
                        </HomeSectionBoundary>
                    )}
                </Suspense>
            </div>
            <Suspense>
                <PhraseWithoutQuestion context={context} />
            </Suspense>
        </>
    );
}

export default withMessages("(app)/[church]/page", ChurchHomePage);
