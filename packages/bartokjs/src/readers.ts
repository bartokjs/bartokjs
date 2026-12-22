// Readers for the client, for what it does not read by itself. Nothing
// here is of the server, and a program that does not name one does not get
// it.

/**
 * Reads a response as text: a reader for the client, which reads
 * `application/json` by itself and nothing else.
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

/** Reads a response as bytes: a reader for the client, as {@link readText}. */
export const readBytes = async (response: Response): Promise<Uint8Array> =>
	new Uint8Array(await response.arrayBuffer());
