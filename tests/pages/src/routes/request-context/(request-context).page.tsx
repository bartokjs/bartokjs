import { whereAmI } from "../../request-context.ts";
import type { Levels } from "../../routes.react.gen.ts";

// Not given the context, on purpose.
export function serverLoad() {
	return { where: whereAmI() };
}

export default function RequestContextPage(
	props: Levels["request-context/(request-context).page"]["props"],
) {
	return (
		<main>
			<p id="where">Asked with {props.where}</p>
		</main>
	);
}
