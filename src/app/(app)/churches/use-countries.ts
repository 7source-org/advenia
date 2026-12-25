import { useRef, useState } from "react";
import { useServerAction } from "@/hooks/use-server-action";
import type { CountryOption } from "@/i18n/countries";
import { listCountriesAction } from "./actions";

/** Every country with its time zones, read once, when a field that offers them asks (`load`). */
export function useCountries() {
    const call = useServerAction();
    const [countries, setCountries] = useState<CountryOption[]>();
    const [error, setError] = useState<string>();
    const reading = useRef(false);

    async function load() {
        if (countries || reading.current) return;
        reading.current = true;
        setError(undefined);
        const result = await call(listCountriesAction);
        reading.current = false;
        if (result.ok) setCountries(result.data);
        else setError(result.error);
    }

    return { countries, error, load: () => void load() };
}
