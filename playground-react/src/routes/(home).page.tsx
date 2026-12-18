import { Counter } from "../components/Counter.tsx";
import type { Levels } from "../routes.gen.ts";

export function serverLoad(ctx: Levels["(home).page"]["ctx"]) {
	return {
		runtime: `Node ${process.versions.node}`,
		// What the app's own hook said, before the pages.
		whole: ctx.renderOptions.stream === false,
	};
}

export default function HomePage(props: Levels["(home).page"]["props"]) {
	return (
		<main>
			<h1>Hello world!</h1>
			<p>
				Rendered with React on {props.runtime}, and sent{" "}
				{props.whole ? "whole" : "as a stream"}.
			</p>
			<p>
				<Counter />
			</p>
		</main>
	);
}
