import { beforeAll, describe, expect, it } from "vitest";

describe("outer", () => {
  it("passes", () => {
    expect(1).toBe(1);
  });

  it("compares objects", () => {
    expect({ a: 1 }).toEqual({ a: 2 });
  });

  it("throws a value that is not an Error", () => {
    throw { code: 7 };
  });

  it("throws an object whose fields are not text", () => {
    // Vitest hands its reporters a nested `toString` as text, not a function.
    throw { message: { toString: () => "" }, diff: 5 };
  });

  it.skip("is skipped", () => {});

  it.todo("is still to do");
});

describe("hooked", () => {
  beforeAll(() => {
    throw new Error("hook boom");
  });

  it("never runs", () => {});
});
