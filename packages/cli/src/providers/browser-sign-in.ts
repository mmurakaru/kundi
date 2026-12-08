import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { stderr } from "node:process";

const LOOPBACK_HOST = "127.0.0.1";
const CALLBACK_PATH = "/auth/callback";
const BROWSER_SIGN_IN_TIMEOUT_MILLISECONDS = 180_000;

export async function browserSignIn<Result>(
  authorize: (redirectUri: string) => {
    readonly authorizationUrl: URL;
    readonly readCallback: (parameters: URLSearchParams) => Result;
  },
  signal: AbortSignal,
): Promise<Result> {
  const deadline = AbortSignal.any([
    signal,
    AbortSignal.timeout(BROWSER_SIGN_IN_TIMEOUT_MILLISECONDS),
  ]);
  const server = createServer();

  deadline.throwIfAborted();
  const listening = once(server, "listening", { signal: deadline });

  server.listen(0, LOOPBACK_HOST);

  try {
    await listening;
    const address = server.address();

    if (!isInternetAddress(address)) throw new Error("Could not start the sign-in listener.");

    const redirectUri = `http://${LOOPBACK_HOST}:${address.port}${CALLBACK_PATH}`;
    const { authorizationUrl, readCallback } = authorize(redirectUri);
    const callback = Promise.withResolvers<Result>();

    const fail = () => callback.reject(deadline.reason);

    deadline.throwIfAborted();
    deadline.addEventListener("abort", fail, { once: true });
    server.on("error", callback.reject);
    server.on("request", (request, response) => {
      const url = URL.parse(request.url ?? "/", redirectUri);

      response.setHeader("Cache-Control", "no-store");
      response.setHeader("Connection", "close");
      response.setHeader("Content-Type", "text/plain; charset=utf-8");
      response.setHeader("Referrer-Policy", "no-referrer");

      if (request.method !== "GET" || url?.pathname !== CALLBACK_PATH) {
        response.writeHead(404).end();

        return;
      }

      if (url.searchParams.get("state") !== authorizationUrl.searchParams.get("state")) {
        response.writeHead(400).end("Sign-in state did not match.");

        return;
      }

      try {
        const result = readCallback(url.searchParams);

        response.end("Return to Kundi to finish signing in.");
        callback.resolve(result);
      } catch (error) {
        response.writeHead(400).end("Sign-in did not finish. Return to Kundi.");
        callback.reject(error);
      }
    });

    try {
      openSignInBrowser(authorizationUrl, () => {
        stderr.write(`Open this URL in your browser:\n${authorizationUrl.href}\n`);
      });

      return await callback.promise;
    } finally {
      deadline.removeEventListener("abort", fail);
    }
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

export function openSignInBrowser(authorizationUrl: URL, onFailure?: () => void): void {
  const opener = spawn(
    process.platform === "darwin" ? "open" : "xdg-open",
    [authorizationUrl.href],
    { stdio: "ignore" },
  );

  opener.once("error", () => onFailure?.());
  opener.once("exit", (code) => {
    if (code !== 0) onFailure?.();
  });
}

function isInternetAddress(
  address: ReturnType<ReturnType<typeof createServer>["address"]>,
): address is { address: string; family: string; port: number } {
  return address !== null && typeof address !== "string";
}
