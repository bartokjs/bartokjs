// Written by the plugin for the routes, from the pages and the layouts.
// Do not edit: it is written again when they change.
/* eslint-disable */
// @ts-nocheck The finder below is generated JavaScript.
import { matcher } from "@bartokjs/pages/client";

const l0 = () => import("./routes/layout.tsx");
const l1 = () => import("./routes/members/layout.tsx");

/** What renders the pages. */
export { renderer } from "@bartokjs/preact/browser";

/**
 * The pages, for the browser. A page is at the place that the server
 * names it by.
 */
export const routes = [
	{
		layouts: [l0],
		page: () => import("./routes/(home).page.tsx"),
		data: false,
	},
	{
		layouts: [l0],
		page: () => import("./routes/lazy/(lazy).page.tsx"),
		data: false,
	},
	{
		layouts: [l0, l1],
		page: () => import("./routes/members/(members).page.tsx"),
		data: true,
	},
	{
		layouts: [l0],
		page: () => import("./routes/todo/(todo).page.tsx"),
		data: true,
	},
	{
		layouts: [l0],
		page: () => import("./routes/[...notFound].page.tsx"),
		data: true,
	},
];

/** Finds the page of a path, as the server's routes do. */
export const find = matcher(
	function (NOT_FOUND, BAD, decode, allow, constants) {
		const [c0, c1, c2, c3, c4, c5, c6, c7, c8, c9] = constants;
		let a;
		return function find(method, path) {
			const length = path.length;
			let end = length;
			while (end > 1 && path.charCodeAt(end - 1) === 47) end--;
			a = undefined;
			if (path.charCodeAt(0) === 47 && 1 <= end) {
				if (end === 1) {
					if (method === "GET") {
						return c0;
					}
					if (method === "HEAD") {
						return c0;
					}
					a = allow(a, c1);
				}
				switch (path.charCodeAt(1)) {
					case 108:
						if (
							path.charCodeAt(2) === 97 &&
							path.charCodeAt(3) === 122 &&
							path.charCodeAt(4) === 121
						) {
							if (end === 5) {
								if (method === "GET") {
									return c2;
								}
								if (method === "HEAD") {
									return c2;
								}
								a = allow(a, c3);
							}
						}
						break;
					case 109:
						if (
							path.charCodeAt(2) === 101 &&
							path.charCodeAt(3) === 109 &&
							path.charCodeAt(4) === 98 &&
							path.charCodeAt(5) === 101 &&
							path.charCodeAt(6) === 114 &&
							path.charCodeAt(7) === 115
						) {
							if (end === 8) {
								if (method === "GET") {
									return c4;
								}
								if (method === "HEAD") {
									return c4;
								}
								a = allow(a, c5);
							}
						}
						break;
					case 116:
						if (
							path.charCodeAt(2) === 111 &&
							path.charCodeAt(3) === 100 &&
							path.charCodeAt(4) === 111
						) {
							if (end === 5) {
								if (method === "GET") {
									return c6;
								}
								if (method === "HEAD") {
									return c6;
								}
								a = allow(a, c7);
							}
						}
						break;
				}
			}
			if (0 === length || path.charCodeAt(0) === 47) {
				if (method === "GET") {
					return { found: true, data: c8, params: { notFound: path.slice(0) } };
				}
				if (method === "HEAD") {
					return { found: true, data: c8, params: { notFound: path.slice(0) } };
				}
				a = allow(a, c9);
			}
			return a === undefined
				? NOT_FOUND
				: { found: false, status: 405, allow: a.slice() };
		};
	},
	[
		{ found: true, data: 0, params: {} },
		["GET", "HEAD"],
		{ found: true, data: 1, params: {} },
		["GET", "HEAD"],
		{ found: true, data: 2, params: {} },
		["GET", "HEAD"],
		{ found: true, data: 3, params: {} },
		["GET", "HEAD"],
		4,
		["GET", "HEAD"],
	],
);
