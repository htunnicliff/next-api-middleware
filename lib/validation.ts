import { Middleware } from "./types";

export function isValidMiddleware(
  input: unknown,
  throwOnFailure = false
): input is Middleware {
  const valid = typeof input === "function" && input.length === 3;
  if (!valid && throwOnFailure) {
    const received =
      typeof input === "function"
        ? `a function with ${input.length}`
        : typeof input;

    throw new Error(
      `Invalid middleware: expected a function with 3 parameters (req, res, next), received ${received}`
    );
  }
  return valid;
}

export function isValidMiddlewareArray(
  input: unknown[],
  throwOnFailure = false
): input is Middleware[] {
  return input.every((item) => isValidMiddleware(item, throwOnFailure));
}
