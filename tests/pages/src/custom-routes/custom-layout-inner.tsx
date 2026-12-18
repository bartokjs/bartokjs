import type { ReactNode } from "react";

export default function CustomLayoutInner(props: { children: ReactNode }) {
	return (
		<>
			<p>Custom Layout Inner</p>
			{props.children}
		</>
	);
}
