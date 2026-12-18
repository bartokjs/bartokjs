import { useEffect, type ReactNode } from "react";
import type { BoundaryProps } from "@bartokjs/pages";
import type { Levels } from "../routes.react.gen.ts";

export const head: Levels["layout"]["head"] = {
	title: "Pages",
	htmlAttributes: { lang: "en" },
};

/** Where the app has no other: what a level that failed is shown as. */
export function Boundary(props: BoundaryProps) {
	return (
		<main>
			<h1>{props.status === 404 ? "Not Found" : "Internal Error"}</h1>
		</main>
	);
}

export default function RootLayout(props: { children: ReactNode }) {
	// What the tests wait for before they click: the page is the browser's.
	useEffect(() => {
		document.body.classList.add("hydrated");
	}, []);

	return (
		<>
			<header>This is a shared header.</header>
			{props.children}
		</>
	);
}
