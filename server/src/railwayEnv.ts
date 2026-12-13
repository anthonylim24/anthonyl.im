import { parsePublishableKey } from "@clerk/shared/keys";

// What Railway tells the process about where it runs. Railway sets these on
// every deployment; in local dev they are all unset.

type Env = Record<string, string | undefined>;

/** Railway's name for the long-lived environment that serves anthonyl.im. */
export const RAILWAY_PRODUCTION_ENVIRONMENT = "production";

/**
 * True in any Railway environment other than production: a PR environment
 * (docs/pr-previews.md) or the `preview` environment they are forked from.
 * Such a deployment runs code from a pull request beside the live database,
 * so it never runs the background jobs and never verifies production sign-ins.
 */
export function isPreviewEnvironment(env: Env = process.env): boolean {
  const name = env.RAILWAY_ENVIRONMENT_NAME?.trim();
  return !!name && name !== RAILWAY_PRODUCTION_ENVIRONMENT;
}

/** The deployment's own `*.up.railway.app` host, when it has a public domain. */
export function railwayPublicHost(env: Env = process.env): string | undefined {
  return env.RAILWAY_PUBLIC_DOMAIN?.trim().toLowerCase() || undefined;
}

export type ClerkInstanceKind = "production" | "development";

/** Which kind of Clerk instance a secret key belongs to. */
export function clerkInstanceKind(secretKey: string | undefined): ClerkInstanceKind | undefined {
  if (!secretKey) return undefined;
  if (secretKey.startsWith("sk_live_")) return "production";
  if (secretKey.startsWith("sk_test_")) return "development";
  return undefined;
}

/**
 * The Clerk secret this process may verify sign-ins with. A preview
 * environment refuses a production key: with one, a token lifted from a real
 * session would be accepted by code from a pull request.
 */
export function clerkSecretFor(env: Env = process.env): string | undefined {
  const key = env.CLERK_SECRET_KEY?.trim() || undefined;
  if (isPreviewEnvironment(env) && clerkInstanceKind(key) === "production") return undefined;
  return key;
}

/**
 * Isolated previews can verify Clerk sessions with the same development
 * instance the frontend uses, without a secret that can administer users.
 * Only the configured publishable key determines where to fetch public keys.
 */
export function previewClerkJwksUrl(env: Env = process.env): string | undefined {
  if (!isPreviewEnvironment(env) || env.CLERK_PREVIEW_PUBLIC_VERIFICATION !== "true") return;
  if (env.CLERK_SECRET_KEY?.trim()) return;
  const key = env.VITE_CLERK_PUBLISHABLE_KEY?.trim();
  if (!key?.startsWith("pk_test_")) return;
  const host = parsePublishableKey(key)?.frontendApi;
  if (!host || !/^[a-z0-9-]+\.clerk\.accounts\.dev$/.test(host)) return;
  return `https://${host}/.well-known/jwks.json`;
}
