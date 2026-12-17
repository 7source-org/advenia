import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";
import { getAssistantAccess } from "@/features/assistant/service";
import { currentChurch } from "../current-church";
import { ChatPage } from "./chat-page";

export async function generateMetadata() {
    return { title: (await getTranslations("Nav"))("churchChat") };
}

// The assistant's dedicated page: the same conversations as the popup, with room to read. No Welcome phrase in chat.
export default async function Page({ params }: { params: Promise<{ church: string }> }) {
    const context = await currentChurch((await params).church);
    const access = context.link ? await getAssistantAccess(context.actor, context.link.id) : null;
    if (!access?.canChat) {
        const [t, nav] = await Promise.all([getTranslations("AssistantChat"), getTranslations("Nav")]);
        return (
            <div className="max-w-xl space-y-4">
                <h1 className="type-title">{nav("churchChat")}</h1>
                <p>{t("unavailable")}</p>
                <Link href="/settings/assistant" className={buttonVariants({ variant: "outline" })}>
                    {t("settingsLink")}
                </Link>
            </div>
        );
    }
    return (
        <ChatPage
            linkId={access.id}
            name={access.name}
            churchName={access.churchName}
            voice={access.voice}
            caps={access.caps}
            blockedUntil={access.blockedUntil?.toISOString() ?? null}
        />
    );
}
