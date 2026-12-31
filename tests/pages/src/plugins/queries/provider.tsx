import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { useServices } from "@bartokjs/react";
import type { ReactNode } from "react";

/**
 * The plugin's component around every page, on both sides: TanStack
 * Query's provider with the client of the side that renders, which is one
 * of the services there (`queries`).
 */
export function Queries(props: { children?: ReactNode }) {
	const { queries } = useServices<{ queries: QueryClient }>();
	return (
		<QueryClientProvider client={queries}>{props.children}</QueryClientProvider>
	);
}
