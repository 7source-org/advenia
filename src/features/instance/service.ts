import { API_VERSIONS, type Instance } from "@/features/instance/schemas";
import { EMAIL_AND_PASSWORD_ENABLED, type SocialProvider } from "@/lib/auth/constants";
import { enabledSocialProviders } from "@/lib/auth/social";
import { env } from "@/lib/env";
import { version } from "../../../package.json";

// Which Instance a client is talking to (ADR 0006): public, before any sign-in, so there is no actor. Only what a
// sign-in screen needs: never secrets, configuration values beyond that, or anything about people.

type InstanceConfig = {
    name: string;
    appUrl: string;
    signUpEnabled: boolean;
    socialProviders: readonly SocialProvider[];
};

/** The Instance as a configuration describes it. */
export function describeInstance(config: InstanceConfig): Instance {
    return {
        name: config.name,
        // The app icon (src/app/icon.svg), served by Next.js at the root
        logoUrl: `${config.appUrl.replace(/\/+$/, "")}/icon.svg`,
        version,
        apiVersions: [...API_VERSIONS],
        signIn: {
            emailAndPassword: EMAIL_AND_PASSWORD_ENABLED,
            signUp: config.signUpEnabled,
            socialProviders: [...config.socialProviders],
        },
    };
}

/** This Instance, as `GET /api/v1/instance` answers it and the sign-in page offers it. */
export function getInstance(): Instance {
    return describeInstance({
        name: env.NEXT_PUBLIC_APP_NAME,
        appUrl: env.NEXT_PUBLIC_APP_URL,
        signUpEnabled: env.AUTH_SIGN_UP_ENABLED,
        socialProviders: enabledSocialProviders,
    });
}
