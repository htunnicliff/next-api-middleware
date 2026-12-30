import { EventEmitter } from "events";
import "jest-extended";
import { NextApiHandler, NextApiRequest, NextApiResponse } from "next";
import { Middleware } from "./types";
import { makeMiddlewareExecutor } from "./executor";

async function callExecutor(executor: NextApiHandler) {
  const req = {} as NextApiRequest;
  const res = {} as NextApiResponse;

  return executor(req, res);
}

describe("makeMiddlewareExecutor", () => {
  describe("Execution order", () => {
    it("invokes callback-style middleware in order", async () => {
      const [cb1, cb2, cb3] = new Array(3).fill(null).map(() =>
        jest.fn((_req, _res, next) => {
          next();
        })
      );

      const handler = jest.fn(async (_, __) => {});

      await callExecutor(makeMiddlewareExecutor([cb1, cb2, cb3])(handler));

      expect(cb1).toHaveBeenCalledBefore(cb2);
      expect(cb2).toHaveBeenCalledAfter(cb1);
      expect(cb3).toHaveBeenCalledAfter(cb2);
      expect(handler).toHaveBeenCalledAfter(cb3);
    });

    it("invokes async middleware in order", async () => {
      const [a1, a2, a3] = new Array(3).fill(null).map(() =>
        jest.fn(async (_req, _res, next) => {
          await next();
        })
      );

      const handler = jest.fn(async (_, __) => {});

      await callExecutor(makeMiddlewareExecutor([a1, a2, a3])(handler));

      expect(a1).toHaveBeenCalledBefore(a2);
      expect(a2).toHaveBeenCalledAfter(a1);
      expect(a3).toHaveBeenCalledAfter(a2);
      expect(handler).toHaveBeenCalledAfter(a3);
    });

    it("invokes a combination of callback-style and async middleware in the correct order", async () => {
      const [cb1, cb2, cb3] = new Array(3).fill(null).map(() =>
        jest.fn((_req, _res, next) => {
          next();
        })
      );

      const [a1, a2, a3] = new Array(3).fill(null).map(() =>
        jest.fn(async (_req, _res, next) => {
          await next();
        })
      );

      const handler = jest.fn(async (_, __) => {});

      await callExecutor(
        makeMiddlewareExecutor([cb1, a1, cb2, a2, cb3, a3])(handler)
      );

      expect(cb1).toHaveBeenCalledBefore(a1);
      expect(a1).toHaveBeenCalledAfter(cb1);
      expect(cb2).toHaveBeenCalledAfter(a1);
      expect(a2).toHaveBeenCalledAfter(cb2);
      expect(cb3).toHaveBeenCalledAfter(a2);
      expect(a3).toHaveBeenCalledAfter(cb3);
      expect(handler).toHaveBeenCalledAfter(a3);
    });
  });

  describe("Setup and teardown", () => {
    it("invokes callback-style setups, async setups, and async teardowns correctly", async () => {
      const [setup1, setup2, setup3, setup4, teardown1, teardown2] = new Array(
        6
      )
        .fill(null)
        .map(() => jest.fn());

      const handler = jest.fn(async (_, __) => {});

      const nestedWaiting1 = jest.fn();
      const nestedWaiting2 = jest.fn();

      const middleware: Middleware[] = [
        (_, __, next) => {
          setup1();
          next();
        },
        (_, __, next) => {
          setup2();
          next();
        },
        async (_, __, next) => {
          setup3();
          await new Promise<void>((resolve) => {
            setTimeout(() => {
              nestedWaiting1();
              resolve();
            }, 500);
          });
          await next();
          teardown2();
        },
        (_, __, next) => {
          setup4();
          next();
        },
        async (_, __, next) => {
          await next();
          teardown1();
          await new Promise<void>((resolve) => {
            setTimeout(() => {
              nestedWaiting2();
              resolve();
            }, 500);
          });
        },
      ];

      await callExecutor(makeMiddlewareExecutor(middleware)(handler));

      expect(setup1).toHaveBeenCalledBefore(setup2);
      expect(setup3).toHaveBeenCalledAfter(setup2);
      expect(setup4).toHaveBeenCalledAfter(setup3);
      expect(setup4).toHaveBeenCalledAfter(nestedWaiting1);
      expect(handler).toHaveBeenCalledAfter(setup4);
      expect(teardown1).toHaveBeenCalledAfter(handler);
      expect(teardown2).toHaveBeenCalledAfter(nestedWaiting2);
      expect(teardown2).toHaveBeenCalledAfter(teardown1);
    });
  });

  describe("Error handling", () => {
    it("prevents further middleware and handler execution when callback-style middleware fails", async () => {
      const [cb1, cb2, cb3] = new Array(3).fill(null).map(() =>
        jest.fn((_req, _res, next) => {
          next();
        })
      );

      const cbFailing = jest.fn((_req, _res, next) => {
        next(new Error("Failure"));
      });

      const [a1, a2, a3] = new Array(3).fill(null).map(() =>
        jest.fn(async (_req, _res, next) => {
          await next();
        })
      );

      const handler = jest.fn(async (_, __) => {});

      await expect(
        callExecutor(
          makeMiddlewareExecutor([cb1, a1, cb2, cbFailing, a2, cb3, a3])(
            handler
          )
        )
      ).toReject();

      expect(cb1).toHaveBeenCalledBefore(a1);
      expect(a1).toHaveBeenCalledAfter(cb1);
      expect(cb2).toHaveBeenCalledAfter(a1);
      expect(cbFailing).toHaveBeenCalledAfter(cb2);
      expect(a2).not.toHaveBeenCalled();
      expect(cb3).not.toHaveBeenCalled();
      expect(a3).not.toHaveBeenCalled();
      expect(handler).not.toHaveBeenCalled();
    });

    it("prevents further middleware and handler execution when async middleware fails", async () => {
      const [cb1, cb2, cb3] = new Array(3).fill(null).map(() =>
        jest.fn((_req, _res, next) => {
          next();
        })
      );

      const aFailing = jest.fn(async (_req, _res, next) => {
        throw new Error("Failed");
      });

      const [a1, a2, a3] = new Array(3).fill(null).map(() =>
        jest.fn(async (_req, _res, next) => {
          await next();
        })
      );

      const handler = jest.fn(async (_, __) => {});

      await expect(
        callExecutor(
          makeMiddlewareExecutor([cb1, a1, cb2, aFailing, a2, cb3, a3])(handler)
        )
      ).toReject();

      expect(cb1).toHaveBeenCalledBefore(a1);
      expect(a1).toHaveBeenCalledAfter(cb1);
      expect(cb2).toHaveBeenCalledAfter(a1);
      expect(aFailing).toHaveBeenCalledAfter(cb2);
      expect(a2).not.toHaveBeenCalled();
      expect(cb3).not.toHaveBeenCalled();
      expect(a3).not.toHaveBeenCalled();
      expect(handler).not.toHaveBeenCalled();
    });

    it("prevents further middleware and handler execution when async middleware fails using soley async middleware", async () => {
      const aFailing = jest.fn(async (_req, _res, _next) => {
        throw new Error("Failed");
      });

      const [a1, a2, a3] = new Array(3).fill(null).map(() =>
        jest.fn(async (_req, _res, next) => {
          await next();
        })
      );

      const handler = jest.fn(async (_, __) => {});

      await expect(
        callExecutor(makeMiddlewareExecutor([a1, a2, aFailing, a3])(handler))
      ).toReject();

      expect(a1).toHaveBeenCalledBefore(a2);
      expect(a2).toHaveBeenCalledAfter(a1);
      expect(aFailing).toHaveBeenCalledAfter(a2);
      expect(a3).not.toBeCalled();
      expect(handler).not.toBeCalled();
    });

    it("enables async middleware to capture errors", async () => {
      const aFailing = jest.fn(async (_req, _res, _next) => {
        throw new Error("Failed");
      });

      const caughtError = jest.fn();

      const aErrorHandler = jest.fn(async (_req, _res, next) => {
        try {
          await next();
        } catch (err) {
          caughtError(err);
        }
      });

      const [a1, a2, a3] = new Array(3).fill(null).map(() =>
        jest.fn(async (_req, _res, next) => {
          await next();
        })
      );

      const handler = jest.fn(async (_, __) => {});

      await callExecutor(
        makeMiddlewareExecutor([a1, a2, aErrorHandler, a3, aFailing])(handler)
      );

      expect(a1).toHaveBeenCalledBefore(a2);
      expect(a2).toHaveBeenCalledAfter(a1);
      expect(aErrorHandler).toHaveBeenCalledAfter(a2);
      expect(a3).toHaveBeenCalledAfter(aErrorHandler);
      expect(aFailing).toHaveBeenCalledAfter(a3);
      expect(handler).not.toBeCalled();
      expect(caughtError).toBeCalled();
    });

    it.each<[string, any]>([
      [
        "callback-style middleware calls it asynchronously",
        (_req: any, _res: any, next: any) => {
          setTimeout(() => next(new Error("Denied")), 5);
        },
      ],
      [
        "a rejected promise is passed along with `catch(next)`",
        (_req: any, _res: any, next: any) => {
          Promise.reject(new Error("Denied")).catch(next);
        },
      ],
      [
        "async middleware has already resolved",
        async (_req: any, _res: any, next: any) => {
          setTimeout(() => next(new Error("Denied")), 5);
        },
      ],
      [
        "async middleware doesn't await it",
        async (_req: any, _res: any, next: any) => {
          next(new Error("Denied"));
        },
      ],
      [
        "it is called again right after `next()`",
        (_req: any, _res: any, next: any) => {
          next();
          next(new Error("Denied"));
        },
      ],
    ])(
      "does not execute the handler after `next(error)` when %s",
      async (_name, middleware) => {
        const later = jest.fn(async (_req, _res, next) => {
          await next();
        });
        const handler = jest.fn();
        const caughtError = jest.fn();

        await callExecutor(
          makeMiddlewareExecutor([
            async (_req, _res, next) => {
              try {
                await next();
              } catch (err) {
                caughtError(err);
              }
            },
            middleware,
            later,
          ])(handler)
        );

        // Wait to be sure that nothing else is executed later
        await new Promise((resolve) => setTimeout(resolve, 20));

        expect(caughtError).toHaveBeenCalledTimes(1);
        expect(caughtError).toHaveBeenCalledWith(new Error("Denied"));
        expect(later).not.toHaveBeenCalled();
        expect(handler).not.toHaveBeenCalled();
      }
    );

    it("does not execute the handler when async middleware fails shortly after calling `next`", async () => {
      const handler = jest.fn();

      await expect(
        callExecutor(
          makeMiddlewareExecutor([
            async (_req, _res, next) => {
              next();
              await Promise.reject(new Error("Failed"));
            },
          ])(handler)
        )
      ).rejects.toThrow("Failed");

      expect(handler).not.toHaveBeenCalled();
    });

    it("rejects when the handler fails after async middleware resolved before calling `next`", async () => {
      await expect(
        callExecutor(
          makeMiddlewareExecutor([
            async (_req, _res, next) => {
              setTimeout(next, 5);
            },
          ])(async () => {
            throw new Error("Failed");
          })
        )
      ).rejects.toThrow("Failed");
    });

    it("rejects when the handler throws a falsy value", async () => {
      const promise = callExecutor(
        makeMiddlewareExecutor([
          async (_req, _res, next) => {
            await next();
          },
        ])(async () => {
          throw undefined;
        })
      );

      await expect(promise).rejects.toBeUndefined();
    });
  });

  describe("Ending the response without calling `next`", () => {
    function mockResponse() {
      return Object.assign(new EventEmitter(), {
        writableEnded: false,
        end(this: any) {
          this.writableEnded = true;
          setTimeout(() => this.emit("close"), 1);
        },
      }) as unknown as NextApiResponse;
    }

    it.each<[string, Middleware]>([
      ["async", async (_req, res, _next) => void res.end()],
      ["callback-style", (_req, res, _next) => void res.end()],
      [
        "delayed callback-style",
        (_req, res, _next) => void setTimeout(() => res.end(), 5),
      ],
    ])(
      "runs earlier teardowns when %s middleware ends the response",
      async (_name, middleware) => {
        const teardown = jest.fn();
        const handler = jest.fn();

        await makeMiddlewareExecutor([
          async (_req, _res, next) => {
            await next();
            teardown();
          },
          middleware,
        ])(handler)({} as NextApiRequest, mockResponse());

        expect(teardown).toHaveBeenCalledTimes(1);
        expect(handler).not.toHaveBeenCalled();
      }
    );

    it("keeps waiting for `next` when the client disconnects", async () => {
      const handler = jest.fn();

      await makeMiddlewareExecutor([
        (_req, res, next) => {
          setTimeout(() => {
            res.emit("close");
            setTimeout(next, 5);
          }, 1);
        },
      ])(handler)({} as NextApiRequest, mockResponse());

      expect(handler).toHaveBeenCalledTimes(1);
    });

    it("doesn't leave listeners on the response", async () => {
      const res = mockResponse();
      const handler = jest.fn(() => {
        expect(res.listenerCount("close")).toBe(0);
      });

      await makeMiddlewareExecutor(
        new Array(20).fill((_req: any, _res: any, next: any) => {
          setTimeout(next, 0);
        })
      )(handler)({} as NextApiRequest, res);

      expect(handler).toHaveBeenCalledTimes(1);
    });

    it("logs errors passed to `next` after the response ended", async () => {
      const log = jest.spyOn(console, "error").mockImplementation(() => {});
      const error = new Error("Late");
      const handler = jest.fn();

      await makeMiddlewareExecutor([
        (_req, res, next) => {
          res.end();
          setTimeout(() => next(error), 5);
        },
      ])(handler)({} as NextApiRequest, mockResponse());

      expect(log).not.toHaveBeenCalled();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(log).toHaveBeenCalledWith(expect.any(String), error);
      expect(handler).not.toHaveBeenCalled();

      log.mockRestore();
    });
  });

  describe("When earlier middleware already ended the response", () => {
    // Responds right away, then lets the rest continue in the background
    const acknowledge: Middleware = async (_req, res, next) => {
      res.end();
      await next();
    };

    const endedResponse = () => {
      const res = Object.assign(new EventEmitter(), {
        writableEnded: false,
        end(this: any) {
          this.writableEnded = true;
          setTimeout(() => this.emit("close"), 1);
        },
      });
      return res as unknown as NextApiResponse;
    };

    it("still executes the handler when `next` is called later", async () => {
      const handler = jest.fn();

      await makeMiddlewareExecutor([
        acknowledge,
        (_req, _res, next) => {
          setTimeout(next, 10);
        },
      ])(handler)({} as NextApiRequest, endedResponse());

      expect(handler).toHaveBeenCalledTimes(1);
    });

    it("still passes late errors to earlier middleware", async () => {
      const error = new Error("Denied");
      const caughtError = jest.fn();
      const handler = jest.fn();

      await makeMiddlewareExecutor([
        async (_req, _res, next) => {
          try {
            await next();
          } catch (err) {
            caughtError(err);
          }
        },
        acknowledge,
        (_req, _res, next) => {
          setTimeout(() => next(error), 10);
        },
      ])(handler)({} as NextApiRequest, endedResponse());

      expect(caughtError).toHaveBeenCalledWith(error);
      expect(handler).not.toHaveBeenCalled();
    });
  });

  describe("Calling `next` without awaiting it", () => {
    const wait = (ms: number) =>
      new Promise((resolve) => setTimeout(resolve, ms));

    const forgetsAwait: Middleware = async (_req, _res, next) => {
      next();
    };

    it("waits for the handler before running earlier teardowns", async () => {
      const calls: string[] = [];

      await callExecutor(
        makeMiddlewareExecutor([
          async (_req, _res, next) => {
            await next();
            calls.push("teardown");
          },
          forgetsAwait,
        ])(async () => {
          await wait(5);
          calls.push("handler");
        })
      );

      expect(calls).toEqual(["handler", "teardown"]);
    });

    it("passes handler errors to earlier middleware", async () => {
      const error = new Error("Failed");
      const unhandled = jest.fn();
      process.on("unhandledRejection", unhandled);

      await expect(
        callExecutor(
          makeMiddlewareExecutor([forgetsAwait])(async () => {
            await wait(5);
            throw error;
          })
        )
      ).rejects.toBe(error);

      await wait(5);
      process.off("unhandledRejection", unhandled);
      expect(unhandled).not.toHaveBeenCalled();
    });

    it("doesn't wait for the handler if the response already ended", async () => {
      const calls: string[] = [];

      await makeMiddlewareExecutor([
        async (_req, res, next) => {
          // For example, a timeout
          await Promise.race([next(), wait(5)]);
          res.end();
        },
      ])(async () => {
        await wait(30);
        calls.push("handler");
      })(
        {} as NextApiRequest,
        {
          end() {
            (this as any).writableEnded = true;
          },
        } as any
      );
      calls.push("resolved");

      await wait(40);
      expect(calls).toEqual(["resolved", "handler"]);
    });
  });
});
