import { type CountryCode, getCountryCallingCode, isSupportedCountry, parsePhoneNumberFromString } from "libphonenumber-js/min";

// Phone numbers (safe to import in client components): stored in E.164, typed and shown relative to a Church's country.
// `libphonenumber-js` with its `min` metadata: validity by country, length and leading digits.

const countryCode = (country: string | undefined): CountryCode | undefined =>
    country && isSupportedCountry(country) ? country : undefined;

/**
 * The number in E.164 (`+5511988887777`), or null when it isn't a valid number. `defaultCountry` (ISO 3166-1 alpha-2)
 * reads a number typed without its `+` prefix as one of that country.
 */
export function normalizePhone(input: string, defaultCountry?: string): string | null {
    const phone = parsePhoneNumberFromString(input.trim(), countryCode(defaultCountry));
    return phone?.isValid() ? phone.number : null;
}

/** How a stored number reads: national when it is of `country` (the Church's), international otherwise. */
export function formatPhone(e164: string, country: string): string {
    const phone = parsePhoneNumberFromString(e164);
    if (!phone) return e164;
    return phone.country === country ? phone.formatNational() : phone.formatInternational();
}

/** A country's calling code with its `+` (`+55` for `BR`); empty for an unknown country. */
export function callingCodeOf(country: string): string {
    const code = countryCode(country);
    return code ? `+${getCountryCallingCode(code)}` : "";
}
