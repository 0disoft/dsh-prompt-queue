import { existsSync, writeFileSync } from "node:fs";
export function apply(ctx) {
  if (
    !process.env.DSH_HOME.includes("pq-smoke-") ||
    process.env.DEEPSEEK_API_KEY !== "test-only"
  )
    throw Error("Only for isolated smoke tests");
  // Seed a second real agent only when the isolated web test requests one.
  const probe = process.env.PQ_SECOND_AGENT;
  if (ctx && probe)
    ctx.inject(["agents", "agentDefaultModel"], (scope) => {
      const timer = setInterval(async () => {
        if (!existsSync(probe + ".request")) return;
        clearInterval(timer);
        const handle = await scope.agents.create({
          agentOptions: scope.agentDefaultModel.currentSelection(),
          meta: { cwd: process.cwd() },
        });
        scope.effect(() => () => handle.dispose());
        writeFileSync(probe, handle.agent.id);
      }, 200);
      scope.effect(() => () => clearInterval(timer));
    });
  const real = globalThis.fetch;
  globalThis.fetch = async (input, options) => {
    const url = String(input.url ?? input);
    if (!url.includes("api.deepseek.com")) return real(input, options);
    if (url.includes("/models")) return new Response(null, { status: 401 });
    await new Promise((resolve) => setTimeout(resolve, 900));
    const event = (type, data = {}) =>
      "event: " +
      type +
      "\ndata: " +
      JSON.stringify({ type, ...data }) +
      "\n\n";
    const content =
      event("message_start", {
        message: {
          id: "msg_1",
          type: "message",
          role: "assistant",
          model: "deepseek-v4.1-flash",
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 10, output_tokens: 0 },
        },
      }) +
      event("content_block_start", {
        index: 0,
        content_block: { type: "text", text: "" },
      }) +
      event("content_block_delta", {
        index: 0,
        delta: { type: "text_delta", text: 'OK\n{"pq_result":"none"}' },
      }) +
      event("content_block_stop", { index: 0 }) +
      event("message_delta", {
        delta: { stop_reason: "end_turn", stop_sequence: null },
        usage: { output_tokens: 1 },
      }) +
      event("message_stop");
    return new Response(content, {
      headers: { "Content-Type": "text/event-stream" },
    });
  };
}
