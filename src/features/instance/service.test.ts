import { describe, expect, it } from "vitest";
import { describeInstance } from "@/features/instance/service";
import { version } from "../../../package.json";

const config = {
    name: "Advenia Central",
    appUrl: "https://advenia.example.org",
    signUpEnabled: false,
    socialProviders: [] as const,
};

describe("describeInstance", () => {
    it("names the Instance, its logo, the Advenia version and the API versions", () => {
        const instance = describeInstance(config);

        expect(instance).toMatchObject({
            name: "Advenia Central",
            logoUrl: "https://advenia.example.org/icon.svg",
            version,
            apiVersions: ["v1"],
        });
    });

    it("tells the enabled sign-in methods", () => {
        expect(describeInstance(config).signIn).toEqual({ emailAndPassword: true, signUp: false, socialProviders: [] });
        expect(describeInstance({ ...config, signUpEnabled: true, socialProviders: ["google", "github"] }).signIn).toEqual({
            emailAndPassword: true,
            signUp: true,
            socialProviders: ["google", "github"],
        });
    });

    it("builds the logo URL without a doubled slash when the app URL ends in one", () => {
        expect(describeInstance({ ...config, appUrl: "https://advenia.example.org/" }).logoUrl).toBe(
            "https://advenia.example.org/icon.svg",
        );
    });
});
