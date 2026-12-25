import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { withMessages } from "@/i18n/area-messages";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../current-church";
import { readComposer } from "./composer-data";
import { readQueue } from "./queue-data";
import { SwapComposer } from "./swap-composer";
import { SwapQueue } from "./swap-queue";
import { readAddress, type SearchParams } from "./swaps-address";

export async function generateMetadata() {
    const t = await getTranslations("Swaps");
    return { title: t("title") };
}

type Props = {
    params: Promise<{ church: string }>;
    searchParams: Promise<SearchParams>;
};

/** The address chooses the screen, and each one reads only what it shows. */
async function SwapsPage({ params, searchParams }: Props) {
    const context = await currentChurch((await params).church);
    if (!can(context, "church:swaps")) notFound();

    const { church } = context;
    const address = readAddress(await searchParams);
    return (
        <>
            {address.screen === "composer" ? (
                <SwapComposer
                    key={JSON.stringify(address)}
                    churchId={church.id}
                    churchSlug={church.slug}
                    initial={await readComposer(context, address)}
                />
            ) : (
                <SwapQueue
                    church={{ id: church.id, slug: church.slug }}
                    hasLink={context.link !== null}
                    canSeeChurchScope={can(context, "church:swaps-all")}
                    data={await readQueue(context, address)}
                />
            )}
            <WelcomePhrase subject="swaps" />
        </>
    );
}

export default withMessages("(app)/[church]/swaps/page", SwapsPage);
