import { Geist } from "next/font/google";

// Typeface of the app. To rebrand, swap the font here (any next/font/google or next/font/local font);
// keep `variable: "--font-sans"` so theme.css and Tailwind pick it up.
export const fontSans = Geist({ subsets: ["latin"], variable: "--font-sans" });
