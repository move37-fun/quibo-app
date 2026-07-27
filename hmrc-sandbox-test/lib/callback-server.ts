/**
 * One-shot loopback HTTP server that catches the OAuth authorization-code redirect.
 *
 * It does double duty. Beyond capturing the `code`, the redirect puts a REAL BROWSER on a
 * server we control — which is the production WEB_APP_VIA_SERVER topology in miniature. So
 * several fraud-prevention header values (user agent, screen geometry, window size, timezone)
 * can be genuinely measured here instead of fabricated. See fraud-headers.ts for which ones.
 */

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";

/** Values collected from the real browser at the callback. Absent if JS was blocked. */
export type BrowserTelemetry = {
  userAgent: string;
  screenWidth: number;
  screenHeight: number;
  scalingFactor: number;
  colourDepth: number;
  windowWidth: number;
  windowHeight: number;
  /** Minutes EAST of UTC, i.e. `-getTimezoneOffset()`. Europe/London in summer = 60. */
  timezoneOffsetMinutes: number;
};

export type AuthorizeCapture = {
  code: string;
  /** The browser's source port on this loopback connection. */
  remotePort: number;
  browser?: BrowserTelemetry;
};

/** Constant-time compare that tolerates differing lengths without throwing. */
function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/**
 * Page shown after HMRC redirects back. The inline script posts the browser-measured values
 * to /telemetry, then the server resolves. Kept deliberately plain — it is on screen for
 * about a second.
 */
const CALLBACK_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>Authorised</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; margin: 4rem auto; max-width: 32rem; color: #1a1a1a; }
  code { background: #f4f4f5; padding: .1rem .3rem; border-radius: .2rem; }
</style>
<h1>Authorised</h1>
<p>You can close this tab and return to the terminal.</p>
<p><small>Sending device telemetry for the fraud-prevention header check&hellip;</small></p>
<script>
  // Values HMRC's WEB_APP_VIA_SERVER spec expects to come from the ORIGINATING DEVICE.
  // Collected here so the smoke test sends real measurements rather than invented ones.
  fetch("/telemetry", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      userAgent: navigator.userAgent,
      screenWidth: screen.width,
      screenHeight: screen.height,
      scalingFactor: window.devicePixelRatio,
      colourDepth: screen.colorDepth,
      windowWidth: window.innerWidth,
      windowHeight: window.innerHeight,
      timezoneOffsetMinutes: -new Date().getTimezoneOffset()
    })
  }).catch(function () { /* server may already have moved on; harmless */ });
</script>
`;

/**
 * Starts the listener, waits for HMRC to redirect the browser back, and resolves with the
 * authorization code plus whatever telemetry the browser managed to report.
 *
 * Binds 127.0.0.1 only — never 0.0.0.0 — so nothing on the LAN can reach it.
 */
export function captureAuthorizationCode(opts: {
  port: number;
  path: string;
  expectedState: string;
  timeoutMs: number;
  /** Called once the code arrives, so the caller can print progress before telemetry lands. */
  onCode?: () => void;
}): Promise<AuthorizeCapture> {
  return new Promise<AuthorizeCapture>((resolve, reject) => {
    let code: string | undefined;
    let remotePort = 0;
    let settled = false;
    /** Grace period for the telemetry POST once we have the code. */
    let telemetryTimer: NodeJS.Timeout | undefined;

    const server = createServer(handle);

    const overallTimer = setTimeout(() => {
      finish(
        undefined,
        new Error(
          `Timed out after ${Math.round(opts.timeoutMs / 1000)}s waiting for the OAuth redirect on http://localhost:${opts.port}${opts.path}`,
        ),
      );
    }, opts.timeoutMs);

    /**
     * `res` — when finishing in response to a request, pass it so the diagnostic body
     * flushes to the browser BEFORE the sockets are destroyed. Without this the user
     * sees a connection reset instead of "State mismatch" or the HMRC error text.
     */
    function finish(capture?: AuthorizeCapture, err?: Error, res?: ServerResponse): void {
      if (settled) return;
      settled = true;
      clearTimeout(overallTimer);
      if (telemetryTimer) clearTimeout(telemetryTimer);

      const shutdown = (): void => {
        // closeAllConnections is required: keep-alive sockets from the browser would
        // otherwise hold the event loop open and the process would never exit.
        server.closeAllConnections();
        server.close(() => {
          if (err) reject(err);
          else if (capture) resolve(capture);
        });
      };

      if (res && !res.writableEnded) res.on("finish", shutdown);
      else if (res) shutdown();
      else shutdown();
    }

    function handle(req: IncomingMessage, res: ServerResponse): void {
      const url = new URL(req.url ?? "/", `http://localhost:${opts.port}`);

      if (req.method === "POST" && url.pathname === "/telemetry") {
        let body = "";
        req.on("data", (chunk) => {
          body += chunk;
        });
        req.on("end", () => {
          res.writeHead(204).end();
          if (!code) return;
          try {
            finish({ code, remotePort, browser: JSON.parse(body) as BrowserTelemetry });
          } catch {
            finish({ code, remotePort });
          }
        });
        return;
      }

      if (url.pathname !== opts.path) {
        res.writeHead(404).end("Not found");
        return;
      }

      const error = url.searchParams.get("error");
      if (error) {
        const description = url.searchParams.get("error_description") ?? "(no description)";
        res.writeHead(400, { "Content-Type": "text/plain" }).end(`Authorisation failed: ${error}`);
        finish(undefined, new Error(`HMRC returned "${error}" — ${description}`), res);
        return;
      }

      const returnedState = url.searchParams.get("state") ?? "";
      if (!safeEqual(returnedState, opts.expectedState)) {
        res.writeHead(400, { "Content-Type": "text/plain" }).end("State mismatch");
        finish(undefined, new Error("OAuth state mismatch — possible CSRF, or a stale browser tab."), res);
        return;
      }

      const returnedCode = url.searchParams.get("code");
      if (!returnedCode) {
        res.writeHead(400, { "Content-Type": "text/plain" }).end("No code");
        finish(undefined, new Error("Redirect carried neither an error nor a code."), res);
        return;
      }

      code = returnedCode;
      remotePort = req.socket.remotePort ?? 0;
      opts.onCode?.();
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(CALLBACK_PAGE);

      // Don't wait forever on telemetry — JS may be blocked, in which case the browser-derived
      // headers degrade to clearly-labelled synthetic values and the run continues.
      // Close over `returnedCode`, not the mutable `code`, so the type stays narrowed.
      telemetryTimer = setTimeout(() => finish({ code: returnedCode, remotePort }), 3000);
    }

    server.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "EADDRINUSE") {
        finish(
          undefined,
          new Error(
            `Port ${opts.port} is already in use. Free it, or set HMRC_REDIRECT_PORT and re-register the redirect URI in the Developer Hub.`,
          ),
        );
        return;
      }
      finish(undefined, err);
    });

    server.listen(opts.port, "127.0.0.1");
  });
}
