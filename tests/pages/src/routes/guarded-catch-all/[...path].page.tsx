import { NO_MATCH } from "bartokjs";

// A page for every path under its folder that never takes one.
export function serverLoad() {
	return NO_MATCH;
}

export default function GuardedCatchAllPage() {
	return <main>I shouldn&apos;t be here!</main>;
}
