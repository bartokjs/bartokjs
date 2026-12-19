import type { RenderOptions } from "@bartokjs/react";
import { BrokenParts } from "../../slow.tsx";

// Sent whole, and failed by what goes wrong in a part: nobody is sent a
// fallback to keep.
export const renderOptions: RenderOptions = {
	stream: false,
	failOnSuspenseError: true,
};

export default function BrokenWholePage() {
	return <BrokenParts />;
}
