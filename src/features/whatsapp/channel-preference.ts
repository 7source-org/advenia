/** The preference belongs to the Person. A Guardian on the Link controls the minor's delivery destinations. */
export function resolveWhatsAppPreference(preference: boolean | null, phone: string | null, minor: boolean): boolean {
    return preference ?? (!!phone && !minor);
}
