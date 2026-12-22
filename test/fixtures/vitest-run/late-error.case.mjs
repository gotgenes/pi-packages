import { afterAll, expect, it } from "vitest";

// Keeps the worker alive until the error below has escaped.
afterAll(() => new Promise((resolve) => setTimeout(resolve, 20)));

it("passes before an error escapes", () => {
  setImmediate(() => {
    throw new Error("late boom");
  });
  Promise.reject({
    message: "late object",
    stack: { toString: () => "" },
    stacks: [{ file: "x", line: { toString: () => "" } }],
  });
  expect(1).toBe(1);
});
