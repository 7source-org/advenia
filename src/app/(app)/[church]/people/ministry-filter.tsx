"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { MinistryOption } from "./person-form-dialog";
import { peopleHref } from "./person-view";

/** The Select can't hold an empty value: this one stands for "every Ministry". */
const ALL = "all";

/** The People list narrowed to who serves in or leads one Ministry (`?ministryId=`, as the API's query). */
export function MinistryFilter({ ministries, selected }: { ministries: MinistryOption[]; selected?: string }) {
    const t = useTranslations("People");
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const items = { [ALL]: t("allMinistries"), ...Object.fromEntries(ministries.map(({ id, name }) => [id, name])) };
    return (
        <Select
            items={items}
            value={selected ?? ALL}
            onValueChange={(value) =>
                router.push(
                    peopleHref(pathname, searchParams, { ministryId: !value || value === ALL ? null : String(value), page: null }),
                    {
                        scroll: false,
                    },
                )
            }>
            <SelectTrigger aria-label={t("ministryFilter")} className="w-full sm:w-56">
                <SelectValue />
            </SelectTrigger>
            <SelectContent>
                <SelectItem value={ALL}>{t("allMinistries")}</SelectItem>
                {ministries.map((ministry) => (
                    <SelectItem key={ministry.id} value={ministry.id}>
                        {ministry.name}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    );
}
