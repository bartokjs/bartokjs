import { Counter } from "../components/Counter.tsx";
import type { Levels } from "../routes.gen.ts";

export function serverLoad() {
	return { runtime: `Node ${process.versions.node}` };
}

export default function HomePage(props: Levels["(home).page"]["props"]) {
	return (
		<main>
			<h1>Hello world!</h1>
			<p>Rendered with React on {props.runtime}.</p>
			<p>
				<Counter />
			</p>
		</main>
	);
}
