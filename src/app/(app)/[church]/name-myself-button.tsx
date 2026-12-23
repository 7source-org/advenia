"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { useServerAction } from "@/hooks/use-server-action";
import { nameMyselfAdministratorAction } from "./people/actions";

/** The read-only banner's way out: the Instance administrator becomes this Church's administrator (the Church sees it). */
export function NameMyselfButton({ churchId }: { churchId: string }) {
    const t = useTranslations("ChurchBanner");
    const router = useRouter();
    const call = useServerAction();
    const [pending, startTransition] = useTransition();

    const nameMyself = () =>
        startTransition(async () => {
            const result = await call(nameMyselfAdministratorAction, churchId);
            if (!result.ok) {
                toastFailure(result);
                return;
            }
            toast.success(t("named"));
            router.refresh();
        });

    return (
        // The Banner's action: underlined text in the strip's own color
        <button
            type="button"
            onClick={nameMyself}
            disabled={pending}
            className="ml-auto cursor-pointer font-semibold underline underline-offset-3 disabled:opacity-50">
            {t("nameMyself")}
        </button>
    );
}
