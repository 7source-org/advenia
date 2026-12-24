import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** The 404 page: an address that does not exist, or that the person may not see (never saying which). */
export async function PageNotFound({ className }: { className?: string }) {
    const t = await getTranslations("Errors");
    const tCommon = await getTranslations("Common");

    return (
        <div className={cn("flex flex-col items-center justify-center gap-4 text-center", className)}>
            <div className="flex flex-col gap-1">
                <h1 className="type-title">{t("notFoundTitle")}</h1>
                <p className="text-muted-foreground">{t("notFoundDescription")}</p>
            </div>
            <Link href="/" className={buttonVariants()}>
                {tCommon("backHome")}
            </Link>
        </div>
    );
}
