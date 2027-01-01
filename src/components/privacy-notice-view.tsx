import { useId } from "react";
import { useFormatter, useTranslations } from "next-intl";
import type { PrivacyNotice } from "@/features/privacy/schemas";
import { formatPhone } from "@/lib/phone";
import { cn } from "@/lib/utils";

type PrivacyNoticeViewProps = {
    /** The current version, its sanitised HTML (the service's allowlist: never markup from anywhere else), language and contact */
    notice: Pick<PrivacyNotice, "html" | "language" | "version" | "publishedAt" | "dataProtectionContact">;
    /** The Church's country: a national phone reads as one of it */
    country?: string;
    className?: string;
    collapseLabel?: string;
};

/** A published Privacy notice: its text, its version and date, and the Data protection contact beside it. */
export function PrivacyNoticeView({ notice, country, className, collapseLabel }: PrivacyNoticeViewProps) {
    const contactId = useId();
    const { html, language, version, publishedAt, dataProtectionContact: contact } = notice;
    const t = useTranslations("PrivacyNotice");
    const format = useFormatter();
    return (
        <div className={cn("flex flex-col gap-6", className)}>
            <p className="text-muted-foreground text-sm">
                {t("versionPublished", { version, date: format.dateTime(publishedAt, "text") })}
            </p>
            {collapseLabel ? (
                <details>
                    <summary className="cursor-pointer text-base font-medium">{collapseLabel}</summary>
                    <RichTextContent className="mt-4 max-w-prose" html={html} lang={language} />
                </details>
            ) : (
                <RichTextContent className="max-w-prose" html={html} lang={language} />
            )}
            {contact && (
                <section aria-labelledby={contactId} className="flex flex-col gap-2 rounded-xl border bg-muted/40 p-4">
                    <h2 id={contactId} className="font-medium">
                        {t("contactTitle")}
                    </h2>
                    <p className="text-muted-foreground text-sm">{t("contactWhy")}</p>
                    <dl className="grid gap-x-6 gap-y-1 text-base sm:grid-cols-[auto_1fr]">
                        <dt className="text-muted-foreground">{t("contactName")}</dt>
                        <dd className="font-medium">{contact.name}</dd>
                        <dt className="text-muted-foreground">{t("contactEmail")}</dt>
                        <dd className="font-medium break-all">
                            <a className="underline underline-offset-2" href={`mailto:${contact.email}`}>
                                {contact.email}
                            </a>
                        </dd>
                        {contact.phone && (
                            <>
                                <dt className="text-muted-foreground">{t("contactPhone")}</dt>
                                <dd className="font-medium">{formatPhone(contact.phone, country ?? "")}</dd>
                            </>
                        )}
                    </dl>
                </section>
            )}
        </div>
    );
}

/** Rich text the server sanitised (the Privacy notice): shown as is, in its own language and the design system's type. */
export function RichTextContent({ html, lang, className }: { html: string; lang?: string; className?: string }) {
    // Safe: only HTML sanitised against the notice's allowlist on every save reaches here
    return <div lang={lang} className={cn("rich-text", className)} dangerouslySetInnerHTML={{ __html: html }} />;
}
