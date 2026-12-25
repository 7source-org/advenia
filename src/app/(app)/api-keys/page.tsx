import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { listApiKeys } from "@/features/api-keys/service";
import { withMessages } from "@/i18n/area-messages";
import { requireActor } from "@/lib/auth";
import { apiDocsEnabled } from "@/lib/env";
import { ApiKeysTable } from "./api-keys-table";
import { CreateApiKeyDialog } from "./create-api-key-dialog";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("ApiKeys");
    return { title: t("metaTitle") };
}

async function ApiKeysPage() {
    const t = await getTranslations("ApiKeys");
    const keys = await listApiKeys(await requireActor());

    return (
        <>
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex flex-col gap-1">
                    <h1 className="type-title">{t("title")}</h1>
                    <p className="max-w-prose text-muted-foreground">{t("description")}</p>
                </div>
                <div className="flex gap-2">
                    {apiDocsEnabled && (
                        <Link href="/api-docs" target="_blank" className={buttonVariants({ variant: "outline" })}>
                            {t("docs")}
                        </Link>
                    )}
                    <CreateApiKeyDialog />
                </div>
            </div>
            <ApiKeysTable data={keys} />
            <WelcomePhrase subject="administration" />
        </>
    );
}

export default withMessages("(app)/api-keys/page", ApiKeysPage);
