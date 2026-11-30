// Read a JSON API response without blowing up on a non-JSON body. Cloud Run (and proxies) answer
// a timed-out or aborted request with plain text such as "upstream request timeout", which
// `res.json()` turns into "Unexpected token 'u'…". This gives the caller `{ success: false,
// error }` with a sentence a member can act on instead.
export async function readJson<T = any>(res: Response, fallback = "Something went wrong. Please try again."): Promise<T> {
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    const timedOut = res.status === 504 || res.status === 408 || /timeout|timed out/i.test(text);
    const error = timedOut ? "That took too long to answer. Please try again in a moment." : fallback;
    return { success: false, error } as unknown as T;
  }
}
