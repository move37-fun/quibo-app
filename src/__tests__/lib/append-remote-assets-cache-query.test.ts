/**
 * Unit tests for appendRemoteAssetsCacheQuery (Supabase landing/press URL cache bust).
 */

import { appendRemoteAssetsCacheQuery } from "../../lib/append-remote-assets-cache-query";

describe("appendRemoteAssetsCacheQuery", () => {
  const prev = process.env.EXPO_PUBLIC_REMOTE_ASSETS_CACHE_VERSION;

  afterEach(() => {
    if (prev === undefined) {
      delete process.env.EXPO_PUBLIC_REMOTE_ASSETS_CACHE_VERSION;
    } else {
      process.env.EXPO_PUBLIC_REMOTE_ASSETS_CACHE_VERSION = prev;
    }
  });

  it("returns url unchanged when cache version is unset", () => {
    delete process.env.EXPO_PUBLIC_REMOTE_ASSETS_CACHE_VERSION;
    expect(
      appendRemoteAssetsCacheQuery(
        "https://x.supabase.co/storage/v1/object/public/landing/a.jpg",
      ),
    ).toBe("https://x.supabase.co/storage/v1/object/public/landing/a.jpg");
  });

  it("returns url unchanged when cache version is blank", () => {
    process.env.EXPO_PUBLIC_REMOTE_ASSETS_CACHE_VERSION = "   ";
    expect(
      appendRemoteAssetsCacheQuery(
        "https://x.supabase.co/storage/v1/object/public/landing/a.jpg",
      ),
    ).toBe("https://x.supabase.co/storage/v1/object/public/landing/a.jpg");
  });

  it("appends ?v= for https URL without query", () => {
    process.env.EXPO_PUBLIC_REMOTE_ASSETS_CACHE_VERSION = "7";
    expect(
      appendRemoteAssetsCacheQuery(
        "https://x.supabase.co/storage/v1/object/public/landing/a.jpg",
      ),
    ).toBe("https://x.supabase.co/storage/v1/object/public/landing/a.jpg?v=7");
  });

  it("appends &v= when URL already has a query string", () => {
    process.env.EXPO_PUBLIC_REMOTE_ASSETS_CACHE_VERSION = "2";
    expect(
      appendRemoteAssetsCacheQuery(
        "https://x.supabase.co/storage/v1/object/sign/bucket/a.jpg?token=abc",
      ),
    ).toBe(
      "https://x.supabase.co/storage/v1/object/sign/bucket/a.jpg?token=abc&v=2",
    );
  });

  it("encodes cache version for query value", () => {
    process.env.EXPO_PUBLIC_REMOTE_ASSETS_CACHE_VERSION = "a/b";
    expect(
      appendRemoteAssetsCacheQuery("https://example.com/file.jpg"),
    ).toBe("https://example.com/file.jpg?v=a%2Fb");
  });

  it("does not append to relative paths", () => {
    process.env.EXPO_PUBLIC_REMOTE_ASSETS_CACHE_VERSION = "1";
    expect(appendRemoteAssetsCacheQuery("/wandr-press-kit.zip")).toBe(
      "/wandr-press-kit.zip",
    );
  });

  it("does not append to data URLs", () => {
    process.env.EXPO_PUBLIC_REMOTE_ASSETS_CACHE_VERSION = "1";
    expect(appendRemoteAssetsCacheQuery("data:image/png;base64,xx")).toBe(
      "data:image/png;base64,xx",
    );
  });

  it("supports http scheme", () => {
    process.env.EXPO_PUBLIC_REMOTE_ASSETS_CACHE_VERSION = "1";
    expect(appendRemoteAssetsCacheQuery("http://example.com/x.jpg")).toBe(
      "http://example.com/x.jpg?v=1",
    );
  });
});
