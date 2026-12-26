"use client";

import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { callingCodeOf, formatPhone, normalizePhone } from "@/lib/phone";

type PhoneInputProps = Omit<React.ComponentProps<"input">, "value" | "onChange" | "type"> & {
    value: string;
    onChange: (value: string) => void;
    /** ISO 3166-1 alpha-2: a number typed without `+` is one of this country (the Church's), shown national */
    country: string;
};

/**
 * A phone number of any country, starting at `country`'s prefix: typed national for that country, or international
 * with its own `+`. Once a valid number is typed it is shown as it reads (national for `country`, international
 * otherwise); the value stays the text typed, normalised to E.164 by the service.
 * Defaults to `autoComplete="off"` so the browser does not offer the reader's own number for someone else; pass
 * `autoComplete="tel"` on the person's own profile.
 */
export function PhoneInput({ value, onChange, onBlur, country, autoComplete = "off", ...props }: PhoneInputProps) {
    const international = value.trim().startsWith("+");
    const prefix = callingCodeOf(country);

    return (
        <InputGroup>
            {!international && prefix && <InputGroupAddon>{prefix}</InputGroupAddon>}
            <InputGroupInput
                {...props}
                type="tel"
                inputMode="tel"
                autoComplete={autoComplete}
                value={value}
                onChange={(event) => onChange(event.target.value)}
                onBlur={(event) => {
                    const e164 = normalizePhone(value, country);
                    if (e164) onChange(formatPhone(e164, country));
                    onBlur?.(event);
                }}
            />
        </InputGroup>
    );
}
