import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { withMessages } from "@/i18n/area-messages";
import { readWhatsAppOptOut } from "@/i18n/link-pages";
import { LinkUnavailable } from "../../access-card";
import { AccessFrame } from "../../access-frame";
import { linkMetadata, readLink } from "../../link-page";
import { WhatsAppOptOutCard } from "./whatsapp-opt-out-card";

export async function generateMetadata(): Promise<Metadata> {
    return linkMetadata((await getTranslations("WhatsAppOptOut"))("title"));
}

/** Turns WhatsApp off from a message's link, in its Person's language; only the button does it. */
async function WhatsAppOptOutPage({ params }: { params: Promise<{ token: string }> }) {
    const { token } = await params;
    const [{ data: view }, t] = await Promise.all([readLink(() => readWhatsAppOptOut(token)), getTranslations("WhatsAppOptOut")]);
    return (
        <AccessFrame>
            {view ? <WhatsAppOptOutCard token={token} view={view} /> : <LinkUnavailable title={t("title")} description={t("invalid")} />}
        </AccessFrame>
    );
}

export default withMessages("(auth)/whatsapp-opt-out/[token]/page", WhatsAppOptOutPage);
