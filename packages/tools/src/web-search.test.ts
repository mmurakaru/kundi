import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import exaResponse from "../test/fixtures/exa.json" with { type: "json" };
import parallelResponse from "../test/fixtures/parallel.json" with { type: "json" };
import { createToolRegistry } from "./registry.ts";

const call = { id: "search", name: "web_search", arguments: { query: "Node.js streams" } };
const signal = new AbortController().signal;

function interceptSearch(respond: (request: Request) => Response | Promise<Response>) {
  const requests: Request[] = [];

  const intercept: typeof fetch = async (target, options) => {
    const request = new Request(target, options);

    requests.push(request);

    return respond(request);
  };

  vi.stubEnv("EXA_API_KEY", undefined);
  vi.stubEnv("PARALLEL_API_KEY", undefined);
  vi.stubGlobal("fetch", intercept);

  return requests;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("web search tool", () => {
  it("returns sources from Exa without credentials or a second request", async () => {
    const requests = interceptSearch(() => Response.json(exaResponse));
    const tools = await createToolRegistry(process.cwd());

    const output = await tools.run(call, signal);

    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe("https://mcp.exa.ai/mcp");
    expect(requests[0]?.headers.has("x-api-key")).toBe(false);
    await expect(requests[0]?.json()).resolves.toMatchObject({
      method: "tools/call",
      params: { name: "web_search_exa", arguments: { query: "Node.js streams" } },
    });
    expect(output).toEqual({
      truncated: false,
      provider: "exa",
      results: [
        {
          title: "Stream | Node.js v26.15.1 Documentation",
          url: "https://nodejs.org/api/stream.html",
          snippet: "## Stream#\n\nStability: 2 - Stable",
        },
        {
          title: "How To Use Streams | Node.js Learn",
          url: "https://nodejs.org/learn/modules/how-to-use-streams",
          snippet: "## What are Node.js Streams?",
        },
      ],
    });
  });

  it("returns both sources and their excerpts from a recorded Parallel response", async () => {
    interceptSearch(() => Response.json(parallelResponse));
    const tools = await createToolRegistry(process.cwd(), { webSearch: { provider: "parallel" } });

    const output = await tools.run(call, signal);

    expect(output).toEqual({
      truncated: false,
      provider: "parallel",
      results: [
        {
          title: "How To Use Streams | Node.js Learn",
          url: "https://nodejs.org/learn/modules/how-to-use-streams",
          snippet: "This approach differs from loading the entire dataset into memory at once.",
        },
        {
          title: "Types of streams | Node.js 27.0.0 Documentation",
          url: "https://nodejs.org/download/release/latest-v27.x/docs/api/stream/types-of-streams.html",
          snippet: "On this page  \n# [Types of streams](#types-of-streams)",
        },
      ],
    });
  });

  it("keeps Exa keyless when its key is blank and Parallel has a key", async () => {
    const requests = interceptSearch(() => Response.json({ id: 1, result: { content: [] } }));

    vi.stubEnv("EXA_API_KEY", "   ");
    vi.stubEnv("PARALLEL_API_KEY", "example-parallel");
    const tools = await createToolRegistry(process.cwd());

    await tools.run(call, signal);

    expect(requests[0]?.headers.has("x-api-key")).toBe(false);
  });

  it("reads carriage-return events and reports shortened excerpts", async () => {
    const text = "Title: Streams\nURL: https://nodejs.org/\nHighlights: " + "a".repeat(2000);
    const result = { content: [{ type: "text", text }] };

    interceptSearch(
      () =>
        new Response(`data: ${JSON.stringify({ id: 1, result })}\r\r`, {
          headers: { "Content-Type": "text/event-stream" },
        }),
    );
    const tools = await createToolRegistry(process.cwd());

    await expect(tools.run(call, signal)).resolves.toMatchObject({
      truncated: true,
      results: [{ snippet: "a".repeat(1500) }],
    });
  });

  it("uses only Parallel and its key when selected", async () => {
    const results = [{ title: null, url: "https://nodejs.org/", excerpts: ["First", "Second"] }];
    const requests = interceptSearch(() =>
      Response.json({ id: 1, result: { content: [], structuredContent: { results } } }),
    );

    vi.stubEnv("EXA_API_KEY", "example-exa");
    vi.stubEnv("PARALLEL_API_KEY", "  example-parallel  ");
    const tools = await createToolRegistry(process.cwd(), { webSearch: { provider: "parallel" } });

    const output = await tools.run(call, signal);

    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe("https://mcp.parallel.ai/mcp");
    expect(requests[0]?.headers.get("x-api-key")).toBe("example-parallel");
    await expect(requests[0]?.json()).resolves.toMatchObject({
      params: {
        name: "web_search",
        arguments: { objective: expect.any(String), search_queries: ["Node.js streams"] },
      },
    });
    expect(output).toEqual({
      truncated: false,
      provider: "parallel",
      results: [
        { title: "https://nodejs.org/", url: "https://nodejs.org/", snippet: "First\n\nSecond" },
      ],
    });
  });

  it("restricts sources to the requested domain and its subdomains", async () => {
    const text = [
      "Title: Wrong\nURL: https://notnodejs.org/",
      "Title: Unsafe\nURL: javascript:alert(1)",
      "Title: Learn\nURL: https://learn.nodejs.org/streams",
    ].join("\n\n---\n\n");
    const requests = interceptSearch(() =>
      Response.json({
        id: 1,
        result: { content: [{ type: "text", text }] },
      }),
    );
    const tools = await createToolRegistry(process.cwd());

    const output = await tools.run(
      {
        ...call,
        arguments: { ...call.arguments, domain: "nodejs.org" },
      },
      signal,
    );

    await expect(requests[0]?.json()).resolves.toMatchObject({
      params: { arguments: { query: "Node.js streams site:nodejs.org" } },
    });
    expect(output).toEqual({
      truncated: false,
      provider: "exa",
      results: [{ title: "Learn", url: "https://learn.nodejs.org/streams", snippet: "" }],
    });
  });

  it("cancels the active search when the caller aborts", async () => {
    const controller = new AbortController();
    const requests = interceptSearch((request) => {
      controller.abort();
      request.signal.throwIfAborted();

      return new Response(null, { status: 500 });
    });
    const tools = await createToolRegistry(process.cwd());

    await expect(tools.run(call, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(requests).toHaveLength(1);
  });

  it("rejects an oversized response before returning any of its sources", async () => {
    const text = "Title: Streams\nURL: https://nodejs.org/\nText: " + "x".repeat(1024 * 1024);

    interceptSearch(() => Response.json({ id: 1, result: { content: [{ type: "text", text }] } }));
    const tools = await createToolRegistry(process.cwd());

    await expect(tools.run(call, signal)).rejects.toThrow("Web search is unavailable");
  });

  it("closes the response stream when the provider rate limits the request", async () => {
    const cancel = vi.fn();

    interceptSearch(() => new Response(new ReadableStream({ cancel }), { status: 429 }));
    const tools = await createToolRegistry(process.cwd());

    await expect(tools.run(call, signal)).rejects.toThrow("Web search is unavailable");
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("does not pass service errors to the model as search results", async () => {
    const requests = interceptSearch(() =>
      Response.json({
        id: 1,
        result: { isError: true, content: [{ type: "text", text: "Private error details" }] },
      }),
    );
    const tools = await createToolRegistry(process.cwd());

    await expect(tools.run(call, signal)).rejects.toThrow(
      /^Web search is unavailable. Try again later\.$/,
    );
    expect(requests).toHaveLength(1);
  });

  it("bounds source text and drops oversized URLs without breaking links", async () => {
    const results = [
      { url: "https://example.org/" + "x".repeat(3000), title: "Long link", excerpts: [] },
      ...Array.from({ length: 6 }, (_, index) => ({
        title: "a".repeat(1000),
        url: "https://example.org/" + index,
        excerpts: ["b".repeat(5000)],
      })),
    ];

    interceptSearch(() =>
      Response.json({ id: 1, result: { content: [], structuredContent: { results } } }),
    );
    const tools = await createToolRegistry(process.cwd(), { webSearch: { provider: "parallel" } });

    const output = await tools.run(call, signal);

    expect(output).toMatchObject({
      results: expect.arrayContaining([
        {
          title: "a".repeat(256),
          url: "https://example.org/0",
          snippet: "b".repeat(1500),
        },
      ]),
    });
    expect(output).toHaveProperty("results.length", 5);
    expect(output).toHaveProperty("truncated", true);
    expect(JSON.stringify(output)).not.toContain("Long link");
  });

  it("shows matching progress before the response and finishes without waiting for disconnect", async () => {
    const onProgress = vi.fn();
    const stream = new TransformStream<string, Uint8Array>({
      transform(text, controller) {
        controller.enqueue(new TextEncoder().encode(text));
      },
    });
    const writer = stream.writable.getWriter();
    const started = Promise.withResolvers<Request>();

    interceptSearch((request) => {
      started.resolve(request);

      return new Response(stream.readable, { headers: { "Content-Type": "text/event-stream" } });
    });
    const tools = await createToolRegistry(process.cwd(), {
      webSearch: { provider: "parallel", onProgress },
    });
    const pending = tools.run(call, signal);
    const request = await started.promise;
    const { params } = z
      .object({
        params: z.object({ _meta: z.object({ progressToken: z.string().min(1) }) }),
      })
      .parse(await request.json());
    const {
      _meta: { progressToken },
    } = params;
    const update = {
      method: "notifications/progress",
      params: { progressToken, progress: 1, total: 3, message: "Reading sources" },
    };

    await writer.write(': keepalive\r\n\r\ndata: {"id":9,"result":{}}\r\n\r\n');
    await writer.write(
      'data: {"method":"notifications/progress","params":{"progressToken":"other","progress":1,"message":"Wrong"}}\n\n',
    );
    await writer.write("da");
    await writer.write("ta: " + JSON.stringify(update) + "\r\n\r");
    await writer.write("\n");
    await vi.waitFor(() => expect(onProgress.mock.calls).toEqual([["Reading sources", "search"]]));

    await writer.write("data: " + JSON.stringify(update) + "\n\n");
    await writer.write(
      'data: {"id":1,\ndata: "result":{"content":[],"structuredContent":{"results":[]}}}\n\n',
    );
    await expect(pending).resolves.toEqual({ provider: "parallel", results: [], truncated: false });
    expect(onProgress.mock.calls).toEqual([
      ["Reading sources", "search"],
      ["", "search"],
    ]);
  });
});
