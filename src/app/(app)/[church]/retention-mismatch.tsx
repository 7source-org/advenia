import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { PrivacyNoticeDraft } from "@/features/privacy/schemas";

/** A published ready text's stated period must follow the Church's actual retention setting. */
export async function RetentionMismatch({ mismatch, slug }: { mismatch: PrivacyNoticeDraft["retentionMismatch"]; slug: string }) {
    if (!mismatch) return null;
    const t = await getTranslations("PrivacyNotice");
    return (
        <div role="alert" className="flex max-w-3xl flex-col items-start gap-2 rounded-lg bg-secondary p-3 text-secondary-foreground">
            <p>
                {mismatch.publishedMonths === null
                    ? t("retentionMismatchNever")
                    : t("retentionMismatch", { months: mismatch.publishedMonths })}
            </p>
            <Link href={`/${slug}/privacy-notice#draft`} prefetch={false} className="font-medium underline underline-offset-2">
                {t("reviewDraft")}
            </Link>
        </div>
    );
}
