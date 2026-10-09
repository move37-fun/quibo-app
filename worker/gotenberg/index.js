import { DurableObject } from "cloudflare:workers";
import { handleRenderRequest, runtimeTiming } from "./runtime";

/** Native Container adapter, deliberately without database or payment bindings. */
export class Gotenberg extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    if (ctx.container?.running) {
      void ctx.blockConcurrencyWhile(() =>
        ctx.container.setInactivityTimeout(60_000),
      );
    }
  }
  async fetch(request) {
    if (!this.ctx.container) return new Response(null, { status: 503 });
    return handleRenderRequest(request, this.ctx.container, runtimeTiming);
  }
}
export default {
  async fetch(request, env) {
    // One stable instance per immutable recipe, in this environment's namespace.
    return env.RENDERER.getByName("gotenberg-v1").fetch(request);
  },
};
