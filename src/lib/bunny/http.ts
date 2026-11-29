/** Longest wait for one Bunny request; an upload passes a longer one. */
const REQUEST_MS = 60_000;

/** One Bunny request with its key in `AccessKey`; a refused one is logged and throws «Bunny <status>: <answer>». */
export async function bunnyFetch(
  url: string,
  init: RequestInit & { key: string },
  timeoutMs = REQUEST_MS,
): Promise<Response> {
  const started = Date.now();
  const res = await fetch(url, {
    ...init,
    headers: {
      accesskey: init.key,
      accept: "application/json",
      ...init.headers,
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const error = `Bunny ${res.status}: ${await res.text()}`;
    console.error(
      `${init.method} ${url}: ${error} (${Date.now() - started} ms)`,
    );
    throw new Error(error);
  }
  return res;
}
