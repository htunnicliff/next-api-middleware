import { NextApiHandler, NextApiRequest, NextApiResponse } from "next";
import { controlledPromise, isPromise } from "./promises";
import { Middleware } from "./types";

// This gets invoked internally by `use` and `label`
export function makeMiddlewareExecutor(middlewareFns: Middleware[]) {
  // This curried function receives an API route
  return function curryApiHandler(apiRouteFn: NextApiHandler): NextApiHandler {
    // The final function returned is a Next API handler that
    // is responsible for executing all the middleware provided,
    // as well as the API route handler
    return async function finalRouteHandler(req, res) {
      await new Executor(middlewareFns, apiRouteFn, req, res).run();
    };
  };
}

export class Executor {
  /**
   * The first middleware function in the queue
   */
  currentFn: Middleware;

  /**
   * Middleware remaining in the queue
   */
  remaining: Middleware[];

  /**
   * The return value of `currentFn`
   */
  result?: void | Promise<void>;

  /**
   * A controlled promise that is used to manage
   * the success or failure of this Executor
   */
  internalPromise = controlledPromise();
  succeed = this.internalPromise.resolve;
  fail = this.internalPromise.reject;

  /**
   * A controlled promise that is used to
   * "pause" async middleware from completing until
   * the rest of the `remaining` queue is executed
   */
  teardownPromise = controlledPromise();

  /**
   * Whether the `remaining` queue has succeeded or failed
   */
  remainingFinished = false;

  /**
   * Whether async middleware resolved while the `remaining`
   * queue was still running, because it didn't await `next()`
   */
  resolvedEarly = false;

  /**
   * Integer representing the position of the executor in
   * the "stack" of all middleware, starting at `1`
   */
  stackPosition: number;

  constructor(
    [currentFn, ...remaining]: Middleware[],
    public apiRouteFn: NextApiHandler,
    public req: NextApiRequest,
    public res: NextApiResponse,
    previousStackPosition?: number
  ) {
    this.currentFn = currentFn;
    this.remaining = remaining;
    this.stackPosition = 1 + (previousStackPosition || 0);
  }

  /**
   * Execute the current middleware function.
   *
   * If it fails, the remaining middleware and API route
   * handler are not executed and the error is thrown up.
   *
   * If it succeeds, an executor is created to handle
   * the remaining middleware.
   */
  async run(): Promise<void> {
    try {
      const cleanupPromise = controlledPromise();
      let middlewareFailed = false;
      let returned = false;
      let nextCalled = false;
      let responseEnded = false;

      // Earlier middleware may respond first and continue in the background,
      // which says nothing about whether this middleware will call `next`
      const alreadyEnded = this.res.writableEnded;

      // Callback-style middleware may end the response without calling
      // `next`, in which case there is nothing left to wait for
      const finishIfEnded = () => {
        if (!alreadyEnded && this.res.writableEnded && !nextCalled) {
          responseEnded = true;
          cleanupPromise.resolve();
          this.succeed();
        }
      };

      const waitForNextOrEnd = () => {
        finishIfEnded();
        if (!nextCalled && !responseEnded) {
          // Mocked responses may lack event methods
          this.res.once?.("close", finishIfEnded);
        }
      };

      // Call the current function
      this.result = this.currentFn(this.req, this.res, (error?: any) => {
        nextCalled = true;
        this.res.off?.("close", finishIfEnded);
        cleanupPromise.resolve();

        if (error) {
          if (responseEnded) {
            // Earlier middleware has already finished, so there is nothing
            // left that could handle this error
            console.error(
              "next-api-middleware: next(error) was called after the response ended",
              error
            );
            return this.teardownPromise.promise;
          }

          // Never execute the rest of the queue after `next(error)`
          middlewareFailed = true;
          this.fail(error);

          // Throw to stop synchronous and async middleware. Callback-style
          // middleware that already returned has nothing left to catch it.
          if (!returned || isPromise(this.result)) {
            throw error;
          }
        }

        // Return teardown promise to "pause" async middleware
        return this.teardownPromise.promise;
      });

      returned = true;

      // Add handlers to async middleware, if available
      if (isPromise(this.result)) {
        this.result.then(
          () => {
            if (nextCalled) {
              if (this.remainingFinished || this.res.writableEnded) {
                this.succeed();
              } else {
                // `next()` wasn't awaited, so `finish` settles this instead
                this.resolvedEarly = true;
              }
            } else {
              // `next` may still be called later (e.g. express-jwt), so
              // treat this like callback-style middleware from now on
              this.result = undefined;
              waitForNextOrEnd();
            }
          },
          (err) => {
            middlewareFailed = true;
            cleanupPromise.resolve();
            this.fail(err);
          }
        );
      } else {
        waitForNextOrEnd();
      }

      await cleanupPromise.promise;

      // Use a microtask to give async middleware a chance to fail
      queueMicrotask(() => {
        if (!middlewareFailed && !responseEnded) {
          // Things look good so far – execute the rest of the queue
          this.runRemaining();
        }
      });
    } catch (err) {
      // Catches errors from synchronous middleware
      this.fail(err);
    }

    return this.internalPromise.promise;
  }

  /**
   * Execute the remaining middleware, then resume the result
   * promise if it is available.
   */
  async runRemaining(): Promise<void> {
    try {
      if (this.remaining.length === 0) {
        // No more middleware, execute the API route handler
        await this.apiRouteFn(this.req, this.res);
      } else {
        // Recursively execute remaining middleware
        const remainingExecutor = new Executor(
          this.remaining,
          this.apiRouteFn,
          this.req,
          this.res,
          this.stackPosition
        );

        await remainingExecutor.run();
      }

      // The remaining queue is now empty
      this.finish();
    } catch (err) {
      // Wrapped so that falsy errors are still treated as failures
      this.finish({ error: err });
    }
  }

  /**
   * Ensure this executor finishes by handling errors
   * correctly, resuming async middleware (if the current
   * middleware is async), or resolving the internal
   * promise as a success.
   */
  finish(failure?: { error: any }) {
    this.remainingFinished = true;

    if (this.resolvedEarly) {
      if (failure) {
        this.fail(failure.error);

        // The error is handled by `fail`, even if nothing awaits `next()`
        this.teardownPromise.promise.catch(() => {});
      } else {
        this.succeed();
      }
    }

    if (isPromise(this.result)) {
      // Current middleware is async
      if (failure) {
        // Let the result have a chance to handle the error
        this.teardownPromise.reject(failure.error);
      } else {
        // Let the result continue its teardown
        this.teardownPromise.resolve();
      }
    } else {
      // Current middleware is synchronous
      if (failure) {
        // Synchronous middleware cannot handle errors, trigger a failure
        this.fail(failure.error);
      } else {
        // Synchronous middleware has no teardown phase, trigger a success
        this.succeed();
      }
    }
  }
}
