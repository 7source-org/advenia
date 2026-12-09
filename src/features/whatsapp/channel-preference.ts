import type { Prisma } from "@prisma/client";
import { notDeleted } from "@/lib/db";

/** Only an active Link in an active Church establishes a current Guardian. */
export const activeGuardianLink = {
    active: true,
    guardianName: { not: null },
    church: { ...notDeleted, active: true },
} satisfies Prisma.LinkWhereInput;

/** The preference belongs to the Person. A Guardian on the Link controls the minor's delivery destinations. */
export function resolveWhatsAppPreference(preference: boolean | null, phone: string | null, minor: boolean): boolean {
    return preference ?? (!!phone && !minor);
}
