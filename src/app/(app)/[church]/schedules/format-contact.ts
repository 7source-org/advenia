import { formatPhone } from "@/lib/phone";

export function formatPersonContact(person: { email?: string | null; phone?: string | null }, country: string): string {
    return [person.email, person.phone ? formatPhone(person.phone, country) : null].filter(Boolean).join(" · ");
}
