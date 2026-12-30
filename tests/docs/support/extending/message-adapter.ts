// Written from the blocks of writing-an-adapter.md: change it there.
import type { SerializedResponse } from "bartokjs";
import { parseRequestTarget } from "bartokjs/adapter";
import { MessageRequest, type AnyHandler } from "./message-request.ts";
import type { IncomingMessage, OutgoingMessage } from "./messages.ts";

export function createMessageHandler(handler: AnyHandler) {
	return async (message: IncomingMessage): Promise<OutgoingMessage> => {
		const target = parseRequestTarget(message.target);
		if (!target) return { status: 400, headers: [], body: "" };

		const pending: Promise<unknown>[] = [];
		const request = new MessageRequest(
			message,
			handler,
			pending,
			target.path,
			target.queryString,
		);

		const response = await handler({ request });
		const result = await write(response);

		await Promise.all(pending);
		return result;
	};
}

async function write(response: SerializedResponse): Promise<OutgoingMessage> {
	const content = response.body;
	let body = "";

	if (typeof content === "string") {
		body = content;
	} else if (content instanceof Uint8Array) {
		body = new TextDecoder().decode(content);
	} else if (content) {
		const decoder = new TextDecoder();
		for await (const chunk of content) {
			body += decoder.decode(chunk, { stream: true });
		}
		body += decoder.decode();
	}

	return { status: response.status, headers: [...response.headers], body };
}
