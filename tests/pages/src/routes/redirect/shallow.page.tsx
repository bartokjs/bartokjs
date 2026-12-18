import { redirect } from "@bartokjs/pages";

export function serverLoad() {
	return redirect("/redirect/target");
}

export default function RedirectingPage() {
	return <main>Not shown</main>;
}
