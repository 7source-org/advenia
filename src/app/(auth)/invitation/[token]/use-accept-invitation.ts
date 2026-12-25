import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import type { AcceptInvitationInput } from "@/features/persons/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { acceptInvitationAction } from "./actions";
import { useAnswer } from "./invitation-frame";

/** What accepting needs of an Invitation, whichever the case */
export type Accepting = {
    token: string;
    church: string;
    /** The notice shown, which accepting consents to; none for a minor, whose Guardian answers apart */
    consent?: AcceptInvitationInput["consent"];
    /** What the Church says that changed in that notice, for whoever had the one before on the page */
    whatChanged?: ReactNode;
};

/**
 * Accepts the Invitation and opens the Church. `pending` until its page arrives; `failure` goes above the button.
 * `noticeChanges`: how many times the Privacy notice was found changed, each of which loaded the new one.
 */
export function useAcceptInvitation({ token, church, consent }: Omit<Accepting, "whatChanged">) {
    const t = useTranslations("Invitation");
    const router = useRouter();
    const call = useServerAction();
    const [pending, start] = useAnswer();
    const [failure, setFailure] = useState<{ error: string; code?: string }>();
    const [noticeChanges, setNoticeChanges] = useState(0);

    const accept = (password?: string) => {
        setFailure(undefined);
        start(async () => {
            const result = await call(acceptInvitationAction, token, { password, consent });
            if (result.ok) {
                toast.success(t("accepted", { church }));
                router.replace(`/${result.data.slug}`);
                // eslint-disable-next-line advenia/refresh-with-reason -- the Church's page may be in another language than this one
                router.refresh();
            } else if (result.code === "CHURCH_LOGIN_EXISTS") {
                // The login already has the Church: the Invitation was cancelled, so the link now shows it dead
                toast.error(t("alreadyLinked", { church }));
                // eslint-disable-next-line advenia/refresh-with-reason -- a refused action revalidates nothing
                router.refresh();
            } else if (result.code === "CONSENT_NOTICE_CHANGED") {
                // The new notice and what is said of it appear together
                start(() => {
                    setNoticeChanges((changes) => changes + 1);
                    // eslint-disable-next-line advenia/refresh-with-reason -- a refused action revalidates nothing
                    router.refresh();
                });
            } else setFailure(result);
        });
    };

    return { accept, pending, failure, noticeChanges };
}
