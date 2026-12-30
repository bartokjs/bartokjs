import { useEffect, useRef, useState } from "preact/hooks";
import type { Heading } from "./docs.server.ts";

// How far under the top of the window a heading can be, in pixels, for its
// section to be the one that is read.
const LINE = 100;

/**
 * The list of a page's headings, beside the page. The link to the section
 * that the reader is in has `aria-current`: the last heading that is above
 * a line near the top of the window, and the last one of the page when the
 * page is scrolled to its end, where a short section never reaches the
 * line.
 */
export function OnThisPage(props: { headings: Heading[] }) {
	const { headings } = props;
	const [current, setCurrent] = useState<string>();
	const nav = useRef<HTMLElement>(null);

	useEffect(() => {
		// The headings are in the page's HTML, which no component renders.
		const elements = headings
			.map((heading) => document.getElementById(heading.id))
			.filter((element) => element !== null);

		let frame = 0;
		function find() {
			frame = 0;
			let id: string | undefined;
			for (const element of elements) {
				if (element.getBoundingClientRect().top > LINE) break;
				id = element.id;
			}

			const root = document.documentElement;
			if (
				root.scrollHeight > innerHeight &&
				scrollY + innerHeight >= root.scrollHeight - 1
			) {
				id = elements.at(-1)?.id;
			}

			setCurrent(id);
		}

		// Once for a frame, however often the browser says that it scrolled.
		function changed() {
			frame ||= requestAnimationFrame(find);
		}

		find();
		addEventListener("scroll", changed, { passive: true });
		addEventListener("resize", changed);
		return () => {
			removeEventListener("scroll", changed);
			removeEventListener("resize", changed);
			cancelAnimationFrame(frame);
		};
	}, [headings]);

	// A list that is longer than the window scrolls by itself, so the link
	// is brought into what shows of it. Not with `scrollIntoView()`, which
	// can scroll the page too.
	useEffect(() => {
		const list = nav.current;
		const link = list?.querySelector("[aria-current]");
		if (!list || !link) return;

		const around = list.getBoundingClientRect();
		const own = link.getBoundingClientRect();
		if (own.top < around.top) list.scrollBy(0, own.top - around.top);
		else if (own.bottom > around.bottom) {
			list.scrollBy(0, own.bottom - around.bottom);
		}
	}, [current]);

	return (
		<nav class="on-this-page" aria-label="On this page" ref={nav}>
			{headings.length > 0 && (
				<>
					<h2>On this page</h2>
					<ul>
						{headings.map((heading) => (
							<li key={heading.id} class={`level-${heading.level}`}>
								<a
									href={`#${heading.id}`}
									aria-current={heading.id === current ? "location" : undefined}
								>
									{heading.text}
								</a>
							</li>
						))}
					</ul>
				</>
			)}
		</nav>
	);
}
