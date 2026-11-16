/**
 * Streaming utility for streaming AI and LLM responses token by token
 * using standard web ReadableStream and Server-Sent Events (SSE).
 */

export function streamTextResponse(
  tokenGenerator: AsyncIterable<string> | Iterable<string>
): Response {
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      try {
        for await (const token of tokenGenerator) {
          controller.enqueue(encoder.encode(token));
        }
      } catch (err) {
        controller.error(err);
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Transfer-Encoding": "chunked",
      "Cache-Control": "no-cache, no-transform",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/**
 * Server-Sent Events (SSE) token streamer for structured AI events.
 */
export function streamSSEResponse(
  eventGenerator: AsyncIterable<{ event?: string; data: string }>
): Response {
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      try {
        for await (const { event, data } of eventGenerator) {
          const payload = event
            ? `event: ${event}\ndata: ${data}\n\n`
            : `data: ${data}\n\n`;
          controller.enqueue(encoder.encode(payload));
        }
      } catch (err) {
        controller.error(err);
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Transfer-Encoding": "chunked",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
