import type { RenderOptions } from "@bartokjs/react";
import type { Levels } from "../../routes.react.gen.ts";
import { slowLoad, SlowParts, type SlowData } from "../../slow.tsx";

// Not bit by bit: the document waits for the part, with React too.
export const renderOptions: RenderOptions = { stream: false };

export function serverLoad({ ctx }: Levels["stream/whole.page"]["serverLoad"]) {
	return slowLoad(ctx);
}

export default function WholePage(props: SlowData) {
	return <SlowParts {...props} />;
}
