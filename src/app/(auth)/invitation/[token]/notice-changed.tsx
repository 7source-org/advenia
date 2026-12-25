import { useTranslations } from "next-intl";
import { ContentChanged } from "../../access-result";
import type { Accepting } from "./use-accept-invitation";

/** Beside the way to accept, once the Church published another Privacy notice while the page was open. */
export function NoticeChanged({ times, consent, whatChanged }: { times: number } & Pick<Accepting, "consent" | "whatChanged">) {
    const t = useTranslations("Invitation");
    if (!times || !consent) return null;
    return (
        <ContentChanged key={times}>
            {t("noticeChanged", { version: consent.version })}
            {whatChanged}
        </ContentChanged>
    );
}
