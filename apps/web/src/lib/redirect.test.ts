import { describe, expect, it } from "vitest";

import { safeRedirectPath } from "./redirect";

describe("safeRedirectPath", () => {
  it("keeps a path on this site", () => {
    expect(safeRedirectPath("/app/quest/0x01/vote?tab=mine")).toBe(
      "/app/quest/0x01/vote?tab=mine",
    );
  });

  it("falls back when there is no target", () => {
    expect(safeRedirectPath(null)).toBe("/app");
    expect(safeRedirectPath(undefined)).toBe("/app");
    expect(safeRedirectPath("")).toBe("/app");
    expect(safeRedirectPath(null, "/login")).toBe("/login");
  });

  it("refuses another site, however it is written", () => {
    for (const target of [
      "https://example.com",
      "javascript:alert(1)",
      "//example.com",
      "/\\example.com",
      "/\t/example.com",
      "/\n/example.com",
      "/..//example.com",
      "app",
    ]) {
      expect(safeRedirectPath(target), target).toBe("/app");
    }
  });

  it("encodes what a Location header cannot carry, and stays on this site", () => {
    expect(safeRedirectPath("/／example.com")).toBe("/%EF%BC%8Fexample.com");
    expect(safeRedirectPath("/日本")).toBe("/%E6%97%A5%E6%9C%AC");
  });

  it("resolves dot segments the way the browser would", () => {
    expect(safeRedirectPath("/app/../login")).toBe("/login");
  });
});
