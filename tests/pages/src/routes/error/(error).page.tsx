export function serverLoad(): object {
	throw new Error("Thrown by a load, for the tests");
}

export default function ErrorPage() {
	return <main>Not shown</main>;
}
