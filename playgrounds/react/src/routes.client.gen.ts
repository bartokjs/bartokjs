// Written by the plugin for the routes, from the pages and the layouts.
// Do not edit: it is written again when they change.
/* eslint-disable */
// @ts-nocheck The finder below is generated JavaScript.
import "@vitejs/plugin-react/preamble";
import { matcher } from "@bartokjs/pages/client";

const l0 = () => import("./routes/layout.tsx");

/** What renders the pages. */
export { renderer } from "@bartokjs/react/browser";

/**
 * The pages, for the browser. A page is at the place that the server
 * names it by.
 */
export const routes = [
	{
		layouts: [l0],
		page: () => import("./routes/(home).page.tsx"),
		data: true,
	},
	{
		layouts: [l0],
		page: () => import("./routes/broken/(broken).page.tsx"),
		data: false,
	},
	{
		layouts: [l0],
		page: () => import("./routes/crash/(crash).page.tsx"),
		data: false,
	},
	{
		layouts: [l0],
		page: () => import("./routes/guestbook/(guestbook).page.tsx"),
		data: true,
	},
	{
		layouts: [l0],
		page: () => import("./routes/held/(held).page.tsx"),
		data: false,
	},
	{
		layouts: [l0],
		page: () => import("./routes/slow/(slow).page.tsx"),
		data: false,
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
		const [c0, c1, c2, c3, c4, c5, c6, c7, c8, c9, c10, c11, c12, c13] =
			constants;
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
					case 98:
						if (
							path.charCodeAt(2) === 114 &&
							path.charCodeAt(3) === 111 &&
							path.charCodeAt(4) === 107 &&
							path.charCodeAt(5) === 101 &&
							path.charCodeAt(6) === 110
						) {
							if (end === 7) {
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
					case 99:
						if (
							path.charCodeAt(2) === 114 &&
							path.charCodeAt(3) === 97 &&
							path.charCodeAt(4) === 115 &&
							path.charCodeAt(5) === 104
						) {
							if (end === 6) {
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
					case 103:
						if (
							path.charCodeAt(2) === 117 &&
							path.charCodeAt(3) === 101 &&
							path.charCodeAt(4) === 115 &&
							path.charCodeAt(5) === 116 &&
							path.charCodeAt(6) === 98 &&
							path.charCodeAt(7) === 111 &&
							path.charCodeAt(8) === 111 &&
							path.charCodeAt(9) === 107
						) {
							if (end === 10) {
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
					case 104:
						if (
							path.charCodeAt(2) === 101 &&
							path.charCodeAt(3) === 108 &&
							path.charCodeAt(4) === 100
						) {
							if (end === 5) {
								if (method === "GET") {
									return c8;
								}
								if (method === "HEAD") {
									return c8;
								}
								a = allow(a, c9);
							}
						}
						break;
					case 115:
						if (
							path.charCodeAt(2) === 108 &&
							path.charCodeAt(3) === 111 &&
							path.charCodeAt(4) === 119
						) {
							if (end === 5) {
								if (method === "GET") {
									return c10;
								}
								if (method === "HEAD") {
									return c10;
								}
								a = allow(a, c11);
							}
						}
						break;
				}
			}
			if (0 === length || path.charCodeAt(0) === 47) {
				if (method === "GET") {
					return {
						found: true,
						data: c12,
						params: { notFound: path.slice(0) },
					};
				}
				if (method === "HEAD") {
					return {
						found: true,
						data: c12,
						params: { notFound: path.slice(0) },
					};
				}
				a = allow(a, c13);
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
		{ found: true, data: 4, params: {} },
		["GET", "HEAD"],
		{ found: true, data: 5, params: {} },
		["GET", "HEAD"],
		6,
		["GET", "HEAD"],
	],
);
