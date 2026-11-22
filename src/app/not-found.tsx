import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";

export default async function NotFound() {
    const t = await getTranslations("Errors");
    const tCommon = await getTranslations("Common");

    return (
        <div className="flex min-h-svh flex-col items-center justify-center gap-4 p-6 text-center">
            <div className="flex flex-col gap-1">
                <h1 className="text-2xl font-semibold tracking-tight">{t("notFoundTitle")}</h1>
                <p className="text-muted-foreground">{t("notFoundDescription")}</p>
            </div>
            <Link href="/" className={buttonVariants()}>
                {tCommon("backHome")}
            </Link>
        </div>
    );
}
