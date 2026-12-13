import { describe, expect, test } from "bun:test";
import {
  clerkInstanceKind,
  clerkSecretFor,
  isPreviewEnvironment,
  previewClerkJwksUrl,
  railwayPublicHost,
} from "./railwayEnv";

describe("isPreviewEnvironment", () => {
  test("off Railway nothing is a preview", () => {
    expect(isPreviewEnvironment({})).toBe(false);
    expect(isPreviewEnvironment({ RAILWAY_ENVIRONMENT_NAME: " " })).toBe(false);
  });

  test("only Railway's production environment is not one", () => {
    expect(isPreviewEnvironment({ RAILWAY_ENVIRONMENT_NAME: "production" })).toBe(false);
    expect(isPreviewEnvironment({ RAILWAY_ENVIRONMENT_NAME: "preview" })).toBe(true);
    expect(isPreviewEnvironment({ RAILWAY_ENVIRONMENT_NAME: "anthonyl.im-pr-664" })).toBe(true);
  });
});

describe("clerkSecretFor", () => {
  test("production and a host that is not Railway keep their key", () => {
    expect(clerkSecretFor({ CLERK_SECRET_KEY: "sk_live_x" })).toBe("sk_live_x");
    expect(clerkSecretFor({ RAILWAY_ENVIRONMENT_NAME: "production", CLERK_SECRET_KEY: "sk_live_x" })).toBe("sk_live_x");
  });

  test("a preview keeps a development key and drops a production one", () => {
    expect(clerkSecretFor({ RAILWAY_ENVIRONMENT_NAME: "pr-1", CLERK_SECRET_KEY: " sk_test_x " })).toBe("sk_test_x");
    expect(clerkSecretFor({ RAILWAY_ENVIRONMENT_NAME: "pr-1", CLERK_SECRET_KEY: "sk_live_x" })).toBeUndefined();
    expect(clerkSecretFor({ RAILWAY_ENVIRONMENT_NAME: "pr-1" })).toBeUndefined();
  });
});

describe("previewClerkJwksUrl", () => {
  const host = "example-123.clerk.accounts.dev";
  const env = {
    RAILWAY_ENVIRONMENT_NAME: "anthonyl.im-pr-7",
    CLERK_PREVIEW_PUBLIC_VERIFICATION: "true",
    VITE_CLERK_PUBLISHABLE_KEY: `pk_test_${btoa(host + "$")}`,
  };

  test("uses the development frontend's public signing keys in opted-in previews", () => {
    expect(previewClerkJwksUrl(env)).toBe(`https://${host}/.well-known/jwks.json`);
    expect(previewClerkJwksUrl({ ...env, CLERK_PREVIEW_PUBLIC_VERIFICATION: undefined })).toBeUndefined();
    expect(previewClerkJwksUrl({ ...env, CLERK_SECRET_KEY: "sk_test_example" })).toBeUndefined();
    expect(previewClerkJwksUrl({ ...env, CLERK_SECRET_KEY: "sk_live_example" })).toBeUndefined();
  });

  test("requires a Railway preview and a Clerk development domain", () => {
    for (const name of [undefined, "production"]) {
      expect(previewClerkJwksUrl({ ...env, RAILWAY_ENVIRONMENT_NAME: name })).toBeUndefined();
    }
    for (const key of [undefined, "pk_test_invalid", `pk_live_${btoa(host + "$")}`, `pk_test_${btoa("clerk.example.com$")}`]) {
      expect(previewClerkJwksUrl({ ...env, VITE_CLERK_PUBLISHABLE_KEY: key })).toBeUndefined();
    }
  });
});

test("clerkInstanceKind reads the key's prefix", () => {
  expect(clerkInstanceKind("sk_live_x")).toBe("production");
  expect(clerkInstanceKind("sk_test_x")).toBe("development");
  expect(clerkInstanceKind("nonsense")).toBeUndefined();
  expect(clerkInstanceKind(undefined)).toBeUndefined();
});

test("railwayPublicHost is unset off Railway", () => {
  expect(railwayPublicHost({})).toBeUndefined();
  expect(railwayPublicHost({ RAILWAY_PUBLIC_DOMAIN: "Site-PR-1.up.railway.app" })).toBe("site-pr-1.up.railway.app");
});
