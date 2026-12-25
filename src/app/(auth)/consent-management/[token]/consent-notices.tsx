import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { NoticeChanges } from "@/components/privacy/notice-changes";
import { PrivacyNoticeView } from "@/components/privacy-notice-view";
import type { PrivacyNotice } from "@/features/privacy/schemas";

/**
 * The Privacy notice consented to and the current one: once, as both, when they are the same text. Otherwise the current one
 * comes first, with what the Church says that changed in it.
 */
export function ConsentNotices({ consented, current }: { consented: PrivacyNotice; current: PrivacyNotice }) {
    const t = useTranslations("ConsentManagement");
    if (consented.version === current.version && consented.language === current.language) {
        return (
            <Notice title={t("sameNotice")}>
                <PrivacyNoticeView notice={current} />
            </Notice>
        );
    }
    return (
        <>
            <Notice title={t("currentNotice")}>
                {consented.version < current.version && <NoticeChanges notice={current} since={consented.version} />}
                <PrivacyNoticeView notice={current} />
            </Notice>
            <Notice title={t("consentedNotice")}>
                <PrivacyNoticeView notice={consented} />
            </Notice>
        </>
    );
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
    return (
        <section className="space-y-3">
            <h2 className="text-lg font-semibold">{title}</h2>
            {children}
        </section>
    );
}
