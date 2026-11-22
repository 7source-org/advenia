"use client";

import { LanguagesIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useTransition } from "react";
import { Button } from "@/components/ui/button";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { setLocale } from "@/i18n/actions";
import { localeNames, locales } from "@/i18n/config";

export function LocaleSwitcher() {
    const t = useTranslations("Language");
    const locale = useLocale();
    const router = useRouter();
    const [pending, startTransition] = useTransition();

    return (
        <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label={t("toggle")} disabled={pending} />}>
                <LanguagesIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuRadioGroup
                    value={locale}
                    onValueChange={(value) =>
                        startTransition(async () => {
                            await setLocale(value);
                            router.refresh();
                        })
                    }>
                    {locales.map((option) => (
                        <DropdownMenuRadioItem key={option} value={option} lang={option}>
                            {localeNames[option]}
                        </DropdownMenuRadioItem>
                    ))}
                </DropdownMenuRadioGroup>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
