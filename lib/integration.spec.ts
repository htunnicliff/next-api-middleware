import cors from "cors";
import { expressjwt } from "express-jwt";
import { createServer, get } from "http";
import { AddressInfo } from "net";
import { sign } from "jsonwebtoken";
import { use } from "./use";

// Runs real middleware against a real HTTP server
async function request(
  middleware: any[],
  headers: Record<string, string> = {}
) {
  const handler = jest.fn((_req, res) => {
    res.end("secret");
  });

  const captureErrors = async (_req: any, res: any, next: any) => {
    try {
      await next();
    } catch (err: any) {
      res.statusCode = err.status ?? 500;
      res.end(err.message);
    }
  };

  const route = use(captureErrors, ...middleware)(handler);
  const server = createServer((req, res) => {
    route(req as any, res as any);
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));

  try {
    return await new Promise<{
      status?: number;
      body: string;
      handler: jest.Mock;
    }>((resolve, reject) => {
      const { port } = server.address() as AddressInfo;

      get({ port, headers, agent: false }, (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => resolve({ status: res.statusCode, body, handler }));
      }).on("error", reject);
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

describe("third-party middleware", () => {
  const jwt = expressjwt({ secret: "shhh", algorithms: ["HS256"] });

  const token = sign({ sub: "user" }, "shhh");

  it("blocks requests that express-jwt rejects", async () => {
    const missing = await request([jwt]);
    expect(missing).toMatchObject({ status: 401 });
    expect(missing.handler).not.toHaveBeenCalled();

    const forged = await request([jwt], {
      authorization: `Bearer ${sign({ sub: "user" }, "wrong")}`,
    });
    expect(forged).toMatchObject({ status: 401 });
    expect(forged.handler).not.toHaveBeenCalled();
  });

  it("allows requests that express-jwt accepts", async () => {
    const { status, body } = await request([jwt], {
      authorization: `Bearer ${token}`,
    });

    expect(status).toBe(200);
    expect(body).toBe("secret");
  });

  const asyncCors = cors({
    origin: (origin, callback) => {
      setTimeout(() => {
        if (origin === "https://allowed.test") callback(null, true);
        else callback(new Error("Denied"));
      }, 5);
    },
  });

  it.each<[string, any]>([
    ["directly", asyncCors],
    [
      "inside async middleware",
      async (req: any, res: any, next: any) => {
        await asyncCors(req, res, next);
      },
    ],
  ])("respects asynchronous cors origins used %s", async (_name, middleware) => {
    const denied = await request([middleware], {
      origin: "https://denied.test",
    });
    expect(denied).toMatchObject({ status: 500, body: "Denied" });
    expect(denied.handler).not.toHaveBeenCalled();

    const allowed = await request([middleware], {
      origin: "https://allowed.test",
    });
    expect(allowed).toMatchObject({ status: 200, body: "secret" });
  });
});
