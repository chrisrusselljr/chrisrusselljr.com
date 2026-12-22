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
