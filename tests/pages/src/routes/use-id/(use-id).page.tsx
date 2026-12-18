import { useId } from "react";

export default function UseIdPage() {
	const id = useId();

	return (
		<main>
			<p id="use-id" data-id={id}>
				{id}
			</p>
		</main>
	);
}
