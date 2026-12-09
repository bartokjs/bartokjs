// For the entries that are servers, when the tests start them: the port is
// printed for the tests, and the server stops when its input ends, which is
// when the tests are over or have died.

/** The port to listen on: that of the environment, or any that is free. */
export const PORT = Number(process.env.PORT ?? 0);

export function untilInputEnds(port: number, stop: () => void): void {
	process.stdout.write(`port ${String(port)}\n`);
	process.stdin.on("end", stop);
	process.stdin.resume();
}
