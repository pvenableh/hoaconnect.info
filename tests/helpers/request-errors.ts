/**
 * Errors as ofetch throws them in the browser, for a component test to reject
 * with. The bodies match Nitro's production handler, whose `statusMessage` is
 * the stock "Server Error" when a route set only `message`.
 */
export const refusedRequest = (url: string, statusCode: number, message: string, data?: unknown) =>
  Object.assign(new Error(`[POST] "${url}": ${statusCode} Server Error`), {
    name: "FetchError",
    statusCode,
    statusMessage: "Server Error",
    data: { error: true, url, statusCode, statusMessage: "Server Error", message, ...(data ? { data } : {}) },
  });

/** The connection went before any answer came. */
export const droppedRequest = (url = "/api/x") =>
  Object.assign(new Error(`[POST] "${url}": <no response> Failed to fetch`), { name: "FetchError" });
