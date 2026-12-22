// What a program that uses the client imports: the client, and the
// readers, which are in files of their own so that the server, which takes
// `defineCodec` from the client's file, does not load them.
export * from "./client.ts";
export { readBytes, readText } from "./readers.ts";
export {
	eventStreamReader,
	type EventStream,
	type EventStreamMessage,
	type EventStreamReaderOptions,
} from "./event-stream-reader.ts";
