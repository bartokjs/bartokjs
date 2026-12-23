// Readers for the client, for what it does not read by itself. Nothing
// here is of the server, and a program that does not name one does not get
// it.

/**
 * Reads a response as text, as a reader for the typed client. By default,
 * the client only reads `application/json`.
 *
 * ```ts
 * const options = {
 * 	readers: { "text/plain": readText, "text/csv": readText },
 * } satisfies ClientOptions;
 *
 * const client = createClient<typeof app, typeof options>(options);
 * ```
 */
export const readText = (response: Response): Promise<string> =>
	response.text();

/**
 * Reads a response as bytes, as a reader for the typed client, like
 * {@link readText}.
 */
export const readBytes = async (response: Response): Promise<Uint8Array> =>
	new Uint8Array(await response.arrayBuffer());
