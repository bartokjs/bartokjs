// Written from the blocks of writing-an-adapter.md: change it there.
export interface IncomingMessage {
	method: string;
	/** The path and the query string, like `/links?page=2` */
	target: string;
	headers?: Record<string, string>;
	body?: string;
}

export interface OutgoingMessage {
	status: number;
	headers: [name: string, value: string][];
	body: string;
}
