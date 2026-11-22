import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ApiReference } from "./api-reference";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("ApiDocs");
    return { title: t("metaTitle") };
}

// Blocked by proxy.ts when API_DOCS_ENABLED=false
export default function ApiDocsPage() {
    return <ApiReference url="/api/docs" />;
}
