import { createTranslator } from "next-intl";
import type { Locale } from "@/i18n/config";
import { messagesFor } from "@/i18n/messages";
import { type ChurchExportContents, EXPORTED_CONTENTS, NOT_EXPORTED_CONTENTS } from "./schemas";

/** What is and is not exported, with its warning, in a language: the same list for the screen and the API. */
export async function exportContents(locale: Locale): Promise<ChurchExportContents> {
    const t = createTranslator({ locale, messages: await messagesFor(locale), namespace: "ChurchExport" });
    return {
        warning: t("warning"),
        exported: EXPORTED_CONTENTS.map((key) => ({ key, text: t(`exported.${key}`) })),
        notExported: NOT_EXPORTED_CONTENTS.map((key) => ({ key, text: t(`notExported.${key}`) })),
        acknowledgement: t("acknowledgement"),
    };
}
