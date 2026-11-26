"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { nameMyselfAdministratorAction } from "./users/actions";

/** The read-only banner's way out: the Instance administrator becomes this Church's administrator (the Church sees it). */
export function NameMyselfButton({ churchId }: { churchId: string }) {
    const t = useTranslations("ChurchBanner");
    const router = useRouter();
    const [pending, startTransition] = useTransition();

    const nameMyself = () =>
        startTransition(async () => {
            const result = await nameMyselfAdministratorAction(churchId);
            if (!result.ok) {
                toast.error(result.error);
                return;
            }
            toast.success(t("named"));
            router.refresh();
        });

    return (
        <Button size="sm" variant="outline" onClick={nameMyself} disabled={pending}>
            {t("nameMyself")}
        </Button>
    );
}
