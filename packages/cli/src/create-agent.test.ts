import { setTimeout as delay } from "node:timers/promises";
import { realpath } from "node:fs/promises";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createProviderTestDirectory,
  providerEventStream,
  interceptRequests,
  responsesStream,
  savedChatGPTAccount,
} from "../test/provider-test-fixtures.ts";
import { createAgent } from "./create-agent.ts";

describe(createAgent, () => {
  beforeEach(async () => {
    await savedChatGPTAccount(Date.now() + 3_600_000);
  });

  it("rejects a workspace that is a regular file", async () => {
    await expect(createAgent({ cwd: import.meta.filename })).rejects.toThrow("working directory");
  });

  it("uses the selected model and keeps the conversation across prompts", async () => {
    const requests = interceptRequests(() => responsesStream());
    const chunks: string[] = [];
    using agent = await createAgent({
      provider: "openai",
      model: "fixture-model",
      onText: (text) => chunks.push(text),
    });

    expect(await agent.prompt("Implement authentication")).toBe("Hello!");
    expect(chunks.join("")).toBe("Hello!");
    await agent.prompt("Review it");

    expect(requests).toHaveLength(2);
    const body = await requests[1]?.json();

    expect(body).toMatchObject({
      model: "fixture-model",
      input: [
        { role: "user", content: "Implement authentication" },
        { role: "assistant", content: "Hello!" },
        { role: "user", content: "Review it" },
      ],
      tools: expect.not.arrayContaining([expect.objectContaining({ name: "shell" })]),
    });
  });

  it("reopens an empty session in its own workspace and uses the selected model", async () => {
    const cwd = await createProviderTestDirectory();
    const requests = interceptRequests(() => responsesStream());
    using original = await createAgent({ cwd, provider: "openai", model: "original" });
    const { sessionId } = original;

    await expect(createAgent({ sessionId })).rejects.toThrow("original working directory");
    await expect(createAgent({ cwd, sessionId, provider: "xai" })).rejects.toThrow("uses openai");

    using resumed = await createAgent({ cwd, sessionId, model: "override" });

    expect(resumed).toMatchObject({ provider: "openai", model: "override", sessionId });
    await resumed.prompt("First");

    using reopened = await createAgent({ cwd, sessionId });

    await reopened.prompt("Second");
    expect(await requests[0]?.json()).toMatchObject({ model: "override" });
    expect(await requests[1]?.json()).toMatchObject({
      model: "original",
      input: [{ content: "First" }, { content: "Hello!" }, { content: "Second" }],
    });
  });

  it("asks the host before shell execution and returns only the final answer", async () => {
    const cwd = await createProviderTestDirectory();
    const approveShell = vi.fn(async () => false);
    const call = {
      type: "function_call",
      call_id: "call_1",
      name: "shell",
      arguments: '{"command":"pwd"}',
    };
    const events = [
      { type: "response.output_text.delta", delta: "Checking" },
      { type: "response.completed", response: { output: [call] } },
    ];
    const requests = interceptRequests(() =>
      requests.length === 1 ? providerEventStream(events) : responsesStream(),
    );
    using agent = await createAgent({
      cwd,
      provider: "openai",
      model: "fixture-model",
      approveShell,
    });

    expect(await agent.prompt("Where am I?")).toBe("Hello!");
    expect(approveShell).toHaveBeenCalledWith(
      { command: "pwd", directory: await realpath(cwd) },
      expect.any(AbortSignal),
    );
    const body = await requests[1]?.json();

    expect(body).toMatchObject({
      input: expect.arrayContaining([
        expect.objectContaining({ output: expect.stringContaining("Shell command was declined.") }),
      ]),
    });
  });

  it("cancels a waiting prompt while another agent still holds the session lock", async () => {
    const started = Promise.withResolvers<void>();
    const response = Promise.withResolvers<Response>();
    const requests = interceptRequests(() => {
      started.resolve();

      return response.promise;
    });
    using owner = await createAgent({ provider: "openai", model: "fixture-model" });
    using waiting = await createAgent({ sessionId: owner.sessionId });
    const running = owner.prompt("First");

    await started.promise;
    const signal = AbortSignal.timeout(100);
    const pending = waiting.prompt("Second", { signal });

    try {
      await expect(Promise.race([pending, delay(1500)])).rejects.toMatchObject({
        name: "TimeoutError",
      });
      expect(requests).toHaveLength(1);
    } finally {
      response.resolve(responsesStream());
      await running;
    }
  });

  it("cancels one in-flight prompt without closing the agent", async () => {
    const controller = new AbortController();
    const started = Promise.withResolvers<void>();
    let waiting = true;

    interceptRequests((request) => {
      if (!waiting) return responsesStream();

      waiting = false;
      started.resolve();

      return new Promise<Response>((_, reject) => {
        request.signal.addEventListener("abort", () => reject(request.signal.reason), {
          once: true,
        });
      });
    });
    using agent = await createAgent({ provider: "openai", model: "fixture-model" });
    const pending = agent.prompt("Wait", { signal: controller.signal });

    await started.promise;
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(await agent.prompt("Continue")).toBe("Hello!");
  });

  it("rejects prompts after disposal without contacting the provider", async () => {
    const requests = interceptRequests(() => responsesStream());
    const agent = await createAgent({ provider: "openai", model: "fixture-model" });

    agent[Symbol.dispose]();
    await expect(agent.prompt("Never send")).rejects.toMatchObject({ name: "AbortError" });
    expect(requests).toHaveLength(0);
  });
});
