import { describe, expect, it } from "vitest";

import { isSamePath } from "~/core/paths";

describe("isSamePath", () => {
  it("ignores trailing separators and dot segments", () => {
    expect(isSamePath("/work/app/", "/work/./app", "linux")).toBe(true);
  });

  it("does not treat a parent or child folder as the same", () => {
    expect(isSamePath("/work", "/work/app", "linux")).toBe(false);
  });

  it("is case-sensitive on Linux only", () => {
    expect(isSamePath("/Work/App", "/work/app", "linux")).toBe(false);
    expect(isSamePath("/Work/App", "/work/app", "darwin")).toBe(true);
  });
});
