import type { Levels } from "../../routes.react.gen.ts";
import { slowLoad, SlowParts, type SlowData } from "../../slow.tsx";

export const head: Levels["stream/slow.page"]["head"] = {
	title: "A part that waits",
};

export function serverLoad({ ctx }: Levels["stream/slow.page"]["serverLoad"]) {
	return slowLoad(ctx);
}

/**
 * A page of which a part waits. With React it is sent bit by bit: what is
 * there at once, with a fallback, and the part when it is there. With
 * Preact the document waits for the part.
 */
export default function SlowPage(props: SlowData) {
	return <SlowParts {...props} />;
}
