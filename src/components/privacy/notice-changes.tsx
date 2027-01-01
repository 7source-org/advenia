import { useTranslations } from "next-intl";
import type { PrivacyNotice } from "@/features/privacy/schemas";

type NoticeChangesProps = {
    notice: Pick<PrivacyNotice, "version" | "summary" | "languages">;
    /** The version the person knows: with others in between, one summary does not tell everything that changed since */
    since?: number;
};

/**
 * What the Church wrote that changed in the current version of its Privacy notice; nothing for version 1. For the server: a link
 * page gives it to its card, which does not receive the messages. The Church writes it once, in a language nobody records: a
 * notice in a single language tells which, and with more of them it is not marked.
 */
export function NoticeChanges({ notice: { version, summary, languages }, since }: NoticeChangesProps) {
    const t = useTranslations("PrivacyNotice");
    if (!summary) return null;
    return (
        <div className="flex flex-col gap-1 text-base">
            <p className="font-medium">{t("changesIn", { version })}</p>
            <p lang={languages.length === 1 ? languages[0] : undefined} className="wrap-anywhere whitespace-pre-line">
                {summary}
            </p>
            {since !== undefined && version - since > 1 && <p className="text-muted-foreground">{t("otherVersionsBetween")}</p>}
        </div>
    );
}
