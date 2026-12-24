import tsParser from "@typescript-eslint/parser";
import { RuleTester } from "eslint";
import { describe, it } from "vitest";
import { authErrorThroughHelper } from "../../eslint/auth-error-through-helper.mjs";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
    languageOptions: { parser: tsParser, ecmaVersion: 2024, sourceType: "module", parserOptions: { ecmaFeatures: { jsx: true } } },
});
const imported = 'import { authClient, signIn } from "@/lib/auth/client";';
const within = (body: string) =>
    `${imported} function useExample(form) { const authRefusal = useAuthRefusal(); async function save() { ${body} } }`;
const asked = "const { error } = await signIn.email({});";

tester.run("auth-error-through-helper", authErrorThroughHelper, {
    valid: [
        within(`${asked} if (error) return applyRefusal(form, authRefusal(error));`),
        within(`${asked} if (error?.code && ENDED.includes(error.code)) leave(); return error && toastFailure(authRefusal(error));`),
        within(`${asked} toast.error(error.status === 429 ? t("wait") : t("failed"));`),
        within("const result = await (on ? authClient.a.enable({}) : authClient.a.disable({})); if (!result.error) use(result.data);"),
        within("await signIn.email({}, { onError: ({ response }) => read(response.headers) });"),
        // Other errors have messages in the person's language
        within("const { error } = await call(saveAction); toast.error(error.message);"),
        "function Field({ error }) { return <FieldError errors={[error]}>{error.message}</FieldError>; }",
    ],
    invalid: [
        within(`${asked} toast.error(error.message);`),
        within(`${asked} toast.error(error?.message ?? t("failed"));`),
        within(`${asked} toast.error(error["message"]);`),
        within(`${asked} form.setError("password", error);`),
        within(`${asked} return <FieldError errors={[error]} />;`),
        within(`${asked} const { message } = error;`),
        within(`${asked} toastFailure(error);`),
        within(`${asked} toast.error(error || t("failed"));`),
        within("const { error: { message } } = await signIn.email({}); toast.error(message);"),
        within("const result = await authClient.a.enable({}); toast.error(result.error.message);"),
        within("const result = await authClient.a.enable({}); show(result.error);"),
        within("await signIn.email({}, { onError: ({ error }) => toast.error(error.message) });"),
        within("await signIn.email({}, { onError: (answer) => toast.error(answer.error.message) });"),
        `const load = () => import("@/lib/auth/client");
        async function leave() { const { signOut } = await load(); const { error } = await signOut(); toast.error(error.message); }`,
    ].map((code) => ({ code, errors: [{ messageId: "use" }] })),
});
