// What a program that uses the client imports: the client, and the
// reader of event streams, which is in a file of its own so that the
// server, which takes `defineCodec` from the client's file, does not load it.
export * from "./client.ts";
export {
	eventStreamReader,
	type EventStream,
	type EventStreamMessage,
	type EventStreamReaderOptions,
} from "./event-stream-reader.ts";
