// What a `<ClientOnly>` of `src/routes/only-browser` loads when the browser
// renders it: the server never asks for this module.
export default function Late() {
	return <p id="late">This part was loaded in the browser.</p>;
}
