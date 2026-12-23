/** Reads what a request sent, or returns null if it's too long. */
export async function readText(request: Request, maxLength: number) {
  const text = await request.text();
  return text.length <= maxLength ? text : null;
}

/** The same for JSON, or null if it isn't JSON. */
export async function readJson(request: Request, maxLength: number) {
  try {
    return JSON.parse((await readText(request, maxLength)) ?? "null");
  } catch {
    return null;
  }
}

/** Everything in the answer from another site, or null as soon as there's more than `max` of it. */
export async function readUpTo(
  body: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  max: number,
) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.length;
    if (size > max) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
