import localFont from "next/font/local";

// Typeface of the app: Outfit, the Advenia design system's only family (headings and body), self-hosted from the brand
// kit (src/fonts, SIL Open Font License) so builds need no network. Keep `variable: "--font-sans"`: theme.css and
// Tailwind pick it up.
export const fontSans = localFont({
    src: "../fonts/Outfit-Variable.ttf",
    weight: "100 900",
    display: "swap",
    variable: "--font-sans",
});
