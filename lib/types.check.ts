// Checked by `pnpm type-check`. This file is never executed or published.
import cors from "cors";
import type { NextApiHandler } from "next";
import { label, Middleware, use } from "./index";

declare const handler: NextApiHandler;

// Callback-style middleware is accepted
use(cors())(handler);
label({ cors: cors() }, ["cors"])()(handler);

export const callbackStyle: Middleware = (req, _res, next) => {
  if (req.method === "GET") next();
  else next(new Error("Denied"));
};

// Async middleware is accepted, including with the `next` type used before 4.0
export const asyncStyle: Middleware = async (_req, _res, next) => {
  await next();
};
export const previousNextType: Middleware = async (
  _req,
  _res,
  next: () => Promise<void>
) => {
  await next();
};

// Results can be awaited
export const wrapper: Middleware = async (req, res, next) => {
  await callbackStyle(req, res, next);
};

// @ts-expect-error Middleware must be a function
use("cors");

// @ts-expect-error Defaults must be the names of registered middleware
label({ cors: cors() }, ["missing"]);
