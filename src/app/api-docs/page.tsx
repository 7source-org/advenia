import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { withMessages } from "@/i18n/area-messages";
import { ApiReference } from "./api-reference";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("ApiDocs");
    return { title: t("metaTitle") };
}

// Blocked by proxy.ts when API_DOCS_ENABLED=false
async function ApiDocsPage() {
    const t = await getTranslations("ApiDocs");
    return <ApiReference url="/api/docs" loading={t("loading")} />;
}

export default withMessages("api-docs/page", ApiDocsPage);
