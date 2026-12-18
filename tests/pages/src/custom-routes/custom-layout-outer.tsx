import { useEffect, type ReactNode } from "react";

export default function CustomLayoutOuter(props: { children: ReactNode }) {
	// As the root layout of the other pages does: these have none of it.
	useEffect(() => {
		document.body.classList.add("hydrated");
	}, []);

	return (
		<>
			<p>Custom Layout Outer</p>
			{props.children}
		</>
	);
}
