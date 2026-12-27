/** Log levels, from the lowest to the highest. */
export type LogLevel = "debug" | "info" | "warn" | "error";

/** Writes a log line, with a message, or with fields and a message. */
export interface LogMethod {
	(message: string): void;
	(fields: object, message?: string): void;
}

/**
 * A logger, which `requestLog()` writes through, and which handlers have
 * as `ctx.log`. It is the part of pino's logger that any logger can
 * implement, so a pino logger is a `Logger` as it is.
 *
 * Pass a caught error as a field, with pino's name for it:
 * `log.error({ err: error }, "The mail was not sent")`.
 */
export interface Logger {
	debug: LogMethod;
	info: LogMethod;
	warn: LogMethod;
	error: LogMethod;
	/** Returns a logger that adds these fields to every line. */
	child(fields: object): Logger;
}

/** Options of `consoleLogger()`. */
export interface ConsoleLoggerOptions {
	/**
	 * Lowest level that is written, or `"silent"` to write nothing, as
	 * pino has it. By default, `"info"`.
	 */
	level?: LogLevel | "silent";
	/**
	 * Format of a line: JSON (`"json"`) or readable text (`"text"`). By
	 * default, text when the output is a terminal, and JSON when it is not:
	 * in a container, under a process manager, or on a platform that
	 * collects the output. A runtime that cannot tell whether its output is
	 * a terminal (Cloudflare Workers) writes JSON.
	 */
	format?: "json" | "text";
}

const RANK = { debug: 0, info: 1, warn: 2, error: 3, silent: 4 } as const;

// What is known of the output, of a runtime that has `process`.
const out = (
	globalThis as {
		process?: {
			stdout?: { isTTY?: boolean };
			env?: Record<string, string | undefined>;
		};
	}
).process;

/**
 * Creates a simple logger that writes to the console, for when that is
 * enough or is the only option. It writes a line for each call, through
 * the `console` method of the line's level (`console.info`,
 * `console.warn`…), because platforms tell the levels apart by the method.
 *
 * It has a lowest level and two formats, and nothing else. It does not
 * remove anything from the fields that it is given, and does not send
 * anything anywhere. For more, pass another logger to `requestLog()`.
 */
export function consoleLogger(options: ConsoleLoggerOptions = {}): Logger {
	const level = options.level ?? "info";
	if (!(level in RANK)) {
		throw new TypeError(
			`consoleLogger: the level must be "debug", "info", "warn", "error", or "silent", not ${JSON.stringify(level)}`,
		);
	}

	const terminal = out?.stdout?.isTTY === true;
	const format = options.format ?? (terminal ? "text" : "json");
	if (format !== "json" && format !== "text") {
		throw new TypeError(
			`consoleLogger: the format must be "json" or "text", not ${JSON.stringify(format)}`,
		);
	}

	return new ConsoleLogger(
		RANK[level],
		format === "json",
		// Colors for a terminal alone, and not where they are not wanted.
		terminal && !out?.env?.NO_COLOR,
		undefined,
	);
}

class ConsoleLogger implements Logger {
	readonly #lowest: number;
	readonly #json: boolean;
	readonly #color: boolean;
	readonly #fields: object | undefined;

	constructor(
		lowest: number,
		json: boolean,
		color: boolean,
		fields: object | undefined,
	) {
		this.#lowest = lowest;
		this.#json = json;
		this.#color = color;
		this.#fields = fields;
	}

	debug(a: string | object, b?: string): void {
		// oxlint-disable-next-line no-console -- it is what this writes to
		if (this.#lowest <= 0) console.debug(this.#line("debug", a, b));
	}

	info(a: string | object, b?: string): void {
		// oxlint-disable-next-line no-console -- it is what this writes to
		if (this.#lowest <= 1) console.info(this.#line("info", a, b));
	}

	warn(a: string | object, b?: string): void {
		if (this.#lowest <= 2) console.warn(this.#line("warn", a, b));
	}

	error(a: string | object, b?: string): void {
		if (this.#lowest <= 3) console.error(this.#line("error", a, b));
	}

	child(fields: object): Logger {
		return new ConsoleLogger(this.#lowest, this.#json, this.#color, {
			...this.#fields,
			...fields,
		});
	}

	#line(level: LogLevel, a: string | object, b: string | undefined): string {
		const message = typeof a === "string" ? a : b;
		const own = typeof a === "string" ? undefined : a;
		const kept = this.#fields;

		try {
			return this.#json
				? json(level, message, kept, own)
				: text(
						level,
						message,
						own === undefined ? kept : { ...kept, ...own },
						this.#color,
					);
		} catch (error) {
			// A field that cannot be written (a circle, a `bigint`): the line
			// is still written, and a log does not fail the request.
			return this.#json
				? JSON.stringify({
						level,
						time: Date.now(),
						msg: message,
						unwritable: String(error),
					})
				: `${level.toUpperCase()} ${message ?? ""} (fields that cannot be written: ${String(error)})`;
		}
	}
}

// An error says nothing as JSON: its name, message and stack are not
// properties that are listed.
function shown(value: unknown): unknown {
	if (!(value instanceof Error)) return value;
	const error: Record<string, unknown> = {
		name: value.name,
		message: value.message,
		stack: value.stack,
	};
	if (value.cause !== undefined) error.cause = shown(value.cause);
	return error;
}

function json(
	level: LogLevel,
	message: string | undefined,
	kept: object | undefined,
	own: object | undefined,
): string {
	// The fields of the logger and then those of the line, which win: both
	// are written into the line as they are, with no object between.
	const line: Record<string, unknown> = { level, time: Date.now() };
	if (kept !== undefined) {
		for (const key in kept) {
			line[key] = shown((kept as Record<string, unknown>)[key]);
		}
	}
	if (own !== undefined) {
		for (const key in own) {
			line[key] = shown((own as Record<string, unknown>)[key]);
		}
	}
	if (message !== undefined) line.msg = message;
	return JSON.stringify(line);
}

const COLOR = {
	debug: "\x1b[2m",
	info: "\x1b[32m",
	warn: "\x1b[33m",
	error: "\x1b[31m",
} as const;

// `12:03:10.123 INFO  message key=value key="two words"`, and the stack of
// an error on the lines after it.
function text(
	level: LogLevel,
	message: string | undefined,
	fields: object | undefined,
	color: boolean,
): string {
	const now = new Date();
	const time =
		String(now.getHours()).padStart(2, "0") +
		":" +
		String(now.getMinutes()).padStart(2, "0") +
		":" +
		String(now.getSeconds()).padStart(2, "0") +
		"." +
		String(now.getMilliseconds()).padStart(3, "0");

	const name = level.toUpperCase().padEnd(5);
	let line = `${time} ${color ? `${COLOR[level]}${name}\x1b[0m` : name}`;
	if (message !== undefined) line += ` ${message}`;

	let stacks = "";
	if (fields !== undefined) {
		for (const key in fields) {
			const value = (fields as Record<string, unknown>)[key];
			if (value === undefined) continue;
			if (value instanceof Error) {
				line += ` ${key}=${quoted(`${value.name}: ${value.message}`)}`;
				if (value.stack) stacks += `\n${value.stack}`;
				continue;
			}
			line += ` ${key}=${
				typeof value === "string" ? quoted(value) : JSON.stringify(value)
			}`;
		}
	}

	return line + stacks;
}

// As it is where it reads as one word, and as JSON has it otherwise.
const quoted = (value: string): string =>
	/^[^\s"=]+$/.test(value) ? value : JSON.stringify(value);
