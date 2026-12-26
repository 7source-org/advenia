import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";
import { paginationQuery } from "@/lib/api/pagination";
import { requireActor } from "@/lib/auth";
import { listMyChurches } from "@/features/privacy/service";
import { withMessages } from "@/i18n/area-messages";
import { MyChurchesTable } from "./churches-table";
export async function generateMetadata() {
    return { title: (await getTranslations("MyChurches"))("title") };
}
async function MyChurchesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const t = await getTranslations("MyChurches");
    const query = paginationQuery.catch(paginationQuery.parse({})).parse(await searchParams);
    const churches = await listMyChurches(await requireActor(), query);
    return (
        <div className="flex flex-col gap-6">
            <div className="flex flex-col gap-3">
                <Link href="/settings" className={buttonVariants({ variant: "ghost", size: "sm", className: "self-start" })}>
                    <ArrowLeftIcon /> {t("backToSettings")}
                </Link>
                <div className="flex flex-col gap-1">
                    <h1 className="type-title">{t("title")}</h1>
                    <p className="text-muted-foreground">{t("description")}</p>
                </div>
            </div>
            <MyChurchesTable churches={churches} />
        </div>
    );
}

export default withMessages("(app)/settings/churches/page", MyChurchesPage);
