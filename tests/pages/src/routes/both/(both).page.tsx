import { Link } from "@bartokjs/react";

// Where the tests go from: a page without anything to load.
export default function BothPage() {
	return (
		<main>
			<h1>Loads of both sides</h1>
			<Link id="to-item" href="/both/item/7">
				An item
			</Link>
			<Link id="to-guarded" href="/both/guarded/7">
				An item behind a guard
			</Link>
			<Link id="to-refused" href="/both/guarded/7?deny">
				An item that the guard refuses
			</Link>
			<Link id="to-shelf" href="/both/shelf/a">
				A shelf
			</Link>
			<Link id="to-plain" href="/both/plain">
				A load that calls plainly
			</Link>
			<Link id="to-shell" href="/client/both">
				A page that the browser renders
			</Link>
			<Link id="to-cached" href="/plugin/both">
				A load that fills a query client
			</Link>
			<Link id="to-begun" href="/plugin/begun">
				A load that begins a query
			</Link>
			<Link id="to-thing" href="/both/passed/thing/5">
				A thing
			</Link>
			<Link id="to-declined" href="/both/passed/thing/0?color=red">
				A thing whose load declines
			</Link>
			<Link id="to-rewritten" href="/both/passed/thing/9?color=red">
				A thing whose load rewrites
			</Link>
			<Link id="to-kept" href="/both/passed/kept/0">
				A page whose load of the browser declines
			</Link>
			<Link id="to-before" href="/both/passed/before">
				A page under a before-load of both sides
			</Link>
			<Link id="to-before-nobody" href="/both/passed/before?as=nobody">
				One that redirects
			</Link>
			<Link id="to-before-refused" href="/both/passed/before?as=refused">
				One that refuses
			</Link>
			<Link id="to-before-gone" href="/both/passed/before?as=gone">
				One that declines
			</Link>
			<Link id="to-before-other" href="/both/passed/before?as=other">
				One that rewrites
			</Link>
			<Link id="to-fetched" href="/both/fetched">
				A page whose load asks the API of the app itself
			</Link>
			<Link id="to-said" href="/both/said/load">
				A page whose load says a value of the common data
			</Link>
			<Link id="to-said-client" href="/both/said/client">
				A page whose load of the browser says one
			</Link>
			<Link id="to-before-served" href="/both/passed/before/served">
				A page with data of the server under it
			</Link>
			<Link
				id="to-before-served-nobody"
				href="/both/passed/before/served?as=nobody"
			>
				The same, where it redirects
			</Link>
		</main>
	);
}
