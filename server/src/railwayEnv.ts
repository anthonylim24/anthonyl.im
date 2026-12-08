// What Railway tells the process about where it runs. Railway sets these on
// every deployment; on the droplet and in local dev they are all unset.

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

/** The commit this deployment was built from, when Railway built it. */
export function deployedCommit(env: Env = process.env): string | undefined {
  return env.RAILWAY_GIT_COMMIT_SHA?.trim() || undefined;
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
 * session would be accepted by code from a pull request. Without a key every
 * Clerk-gated route answers 401, which is the safe way to be misconfigured.
 */
export function clerkSecretFor(env: Env = process.env): string | undefined {
  const key = env.CLERK_SECRET_KEY?.trim() || undefined;
  if (isPreviewEnvironment(env) && clerkInstanceKind(key) === "production") return undefined;
  return key;
}
