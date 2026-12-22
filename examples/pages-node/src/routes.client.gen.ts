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
		page: () => import("./routes/links/(links).page.tsx"),
		data: true,
	},
	{
		layouts: [l0],
		page: () => import("./routes/links/[slug].page.tsx"),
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
	function (NOT_FOUND, BAD, decode, allow, constants) {const[c0,c1,c2,c3,c4,c5,c6,c7]=constants;let a;return function find(method,path){const length=path.length;let end=length;while(end>1&&path.charCodeAt(end-1)===47)end--;a=undefined;if(path.charCodeAt(0)===47&&1<=end){if(end===1){if(method==="GET"){return c0;}if(method==="HEAD"){return c0;}a=allow(a,c1);}if(path.charCodeAt(1)===108&&path.charCodeAt(2)===105&&path.charCodeAt(3)===110&&path.charCodeAt(4)===107&&path.charCodeAt(5)===115){if(end===6){if(method==="GET"){return c2;}if(method==="HEAD"){return c2;}a=allow(a,c3);}if(path.charCodeAt(6)===47&&7<=end){{let e0=path.indexOf("/",7);if(e0===-1)e0=end;if(e0>7){{if(end===e0){if(method==="GET"){let p0=path.slice(7,e0);if(p0.indexOf("%")!==-1&&(p0=decode(p0))===undefined)return BAD;return{found:true,data:c4,params:{"slug":p0,}};}if(method==="HEAD"){let p0=path.slice(7,e0);if(p0.indexOf("%")!==-1&&(p0=decode(p0))===undefined)return BAD;return{found:true,data:c4,params:{"slug":p0,}};}a=allow(a,c5);}}}}}}}if(0===length||path.charCodeAt(0)===47){if(method==="GET"){return{found:true,data:c6,params:{"notFound":path.slice(0),}};}if(method==="HEAD"){return{found:true,data:c6,params:{"notFound":path.slice(0),}};}a=allow(a,c7);}return a===undefined?NOT_FOUND:{found:false,status:405,allow:a.slice()};}},
	[{"found":true,"data":0,"params":{}},["GET","HEAD"],{"found":true,"data":1,"params":{}},["GET","HEAD"],2,["GET","HEAD"],3,["GET","HEAD"]],
);
