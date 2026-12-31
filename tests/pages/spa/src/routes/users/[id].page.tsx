import type { Levels } from "../../routes.react.gen.ts";

type Level = Levels["users/[id].page"];

// The data is the browser's: there is no server to ask.
export async function clientLoad({ params }: Level["clientLoad"]) {
	await new Promise((resolve) => setTimeout(resolve, 10));
	return { name: params.id === "7" ? "Ada" : "Grace" };
}

export const head: Level["head"] = (props, { params }) => ({
	title: `User ${params.id}: ${props.name}`,
});

export default function User(props: Level["props"]) {
	return <h1>User: {props.name}</h1>;
}
