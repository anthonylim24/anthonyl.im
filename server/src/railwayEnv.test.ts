import { describe, expect, test } from "bun:test";
import {
  clerkInstanceKind,
  clerkSecretFor,
  deployedCommit,
  isPreviewEnvironment,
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
  test("production and the droplet keep their key", () => {
    expect(clerkSecretFor({ CLERK_SECRET_KEY: "sk_live_x" })).toBe("sk_live_x");
    expect(clerkSecretFor({ RAILWAY_ENVIRONMENT_NAME: "production", CLERK_SECRET_KEY: "sk_live_x" })).toBe("sk_live_x");
  });

  test("a preview keeps a development key and drops a production one", () => {
    expect(clerkSecretFor({ RAILWAY_ENVIRONMENT_NAME: "pr-1", CLERK_SECRET_KEY: " sk_test_x " })).toBe("sk_test_x");
    expect(clerkSecretFor({ RAILWAY_ENVIRONMENT_NAME: "pr-1", CLERK_SECRET_KEY: "sk_live_x" })).toBeUndefined();
    expect(clerkSecretFor({ RAILWAY_ENVIRONMENT_NAME: "pr-1" })).toBeUndefined();
  });
});

test("clerkInstanceKind reads the key's prefix", () => {
  expect(clerkInstanceKind("sk_live_x")).toBe("production");
  expect(clerkInstanceKind("sk_test_x")).toBe("development");
  expect(clerkInstanceKind("nonsense")).toBeUndefined();
  expect(clerkInstanceKind(undefined)).toBeUndefined();
});

test("deployedCommit and railwayPublicHost are unset off Railway", () => {
  expect(deployedCommit({})).toBeUndefined();
  expect(deployedCommit({ RAILWAY_GIT_COMMIT_SHA: "abc123" })).toBe("abc123");
  expect(railwayPublicHost({})).toBeUndefined();
  expect(railwayPublicHost({ RAILWAY_PUBLIC_DOMAIN: "Site-PR-1.up.railway.app" })).toBe("site-pr-1.up.railway.app");
});
