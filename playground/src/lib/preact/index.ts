// What a page or a component of Preact takes from the renderer.
export {
	Head,
	useHead,
	useLocation,
	useNavigate,
	useNavigationBlocker,
	type NavigationBlocker,
	type UseLocationResult,
} from "./context.ts";
export { Link, type LinkProps } from "./link.tsx";
export type {
	HeadElement,
	HeadProps,
	LinkElement,
	MetaElement,
	NoscriptElement,
	RemovedElement,
	ScriptElement,
	StyleElement,
} from "../head.ts";
