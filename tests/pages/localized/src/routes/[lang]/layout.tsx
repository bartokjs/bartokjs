import { useEffect, type ReactNode } from "react";
import { Link, useLocation } from "@bartokjs/react";
import { site } from "../../addresses.ts";
import type { Levels } from "../../routes.react.gen.ts";

type Level = Levels["[lang]/layout"];

// The language is a parameter of every page here: of the path where an
// address has it, and of the address itself where it does not.
export function serverLoad(ctx: Level["ctx"]) {
	return { lang: ctx.params.lang };
}

export const head: Level["head"] = ({ lang }) => ({
	title: "Localized",
	htmlAttributes: { lang },
});

export default function Layout(
	props: Level["props"] & { children: ReactNode },
) {
	const { lang } = props;
	// The addresses as this page links to them: one on another host has
	// this page's port.
	const here = site.at(useLocation().current);
	// For the tests, which wait for the browser to have taken the page over.
	useEffect(() => {
		document.body.classList.add("hydrated");
	}, []);

	return (
		<div id="layout">
			<nav>
				<Link id="to-home" href={here.href("/{lang}", { lang })}>
					Home
				</Link>
				<Link id="to-about" href={here.href("/{lang}/about", { lang })}>
					About
				</Link>
				<Link
					id="to-product"
					href={here.href("/{lang}/products/{id}", { lang, id: "5" })}
				>
					Product 5
				</Link>
				{/* A page's own path, which is no address of the page. */}
				<Link id="to-own-path" href={`/${lang}/about?from=own`}>
					About, by its own path
				</Link>
				{/* A path that the server redirects to the visitor's language. */}
				<Link id="to-auto" href="/auto/about?from=auto">
					About, in your language
				</Link>
				{/* The own path of a page whose address is on another host. */}
				<Link id="to-other-host" href="/fr/about">
					About, in French
				</Link>
				<Link id="to-nowhere" href="/xx/about">
					Nowhere
				</Link>
			</nav>
			{props.children}
		</div>
	);
}
