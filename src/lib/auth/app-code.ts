/** The code of an authenticator app as the server compares it: many apps show it in groups ("123 456"). */
export const appCode = (typed: string) => typed.replace(/\s/g, "");
