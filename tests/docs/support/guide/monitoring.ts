// What the guide's examples import as "./monitoring.ts": a stand-in for
// the client of an error tracker.
export function report(error: unknown, details?: Record<string, unknown>) {
	console.error("Reported:", error, details ?? "");
}
