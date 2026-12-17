// Written by the plugin for the routes, from the pages and the layouts.
// Do not edit: it is written again when they change.
/* eslint-disable */
// @ts-nocheck The finder below is generated JavaScript.
import { matcher } from "../../client.ts";

const l0 = () => import("./routes/layout.ts");
const l1 = () => import("./routes/admin/layout.ts");
const l2 = () => import("./routes/admin/[org]/layout.ts");

/** What renders the pages. */
export { renderer } from "@bartokjs/pages-preact/browser";

/**
 * The pages, for the browser. A page is at the place that the server
 * names it by.
 */
export const routes = [
	{
		layouts: [l0],
		page: () => import("./routes/(home).page.ts"),
		data: true,
	},
	{
		layouts: [l0, l1, l2],
		page: () => import("./routes/admin/[org]/(org).page.ts"),
		data: true,
	},
	{
		layouts: [l0, l1, l2],
		page: () => import("./routes/admin/[org]/members/[id].page.ts"),
		data: true,
	},
	{
		layouts: [l0],
		page: () => import("./routes/[...rest].page.ts"),
		data: true,
	},
];

/** Finds the page of a path, as the server's routes do. */
export const find = matcher(
	function (NOT_FOUND, BAD, decode, allow, constants) {const[c0,c1,c2,c3,c4,c5,c6,c7]=constants;let a;return function find(method,path){const length=path.length;let end=length;while(end>1&&path.charCodeAt(end-1)===47)end--;a=undefined;if(path.charCodeAt(0)===47&&1<=end){if(end===1){if(method==="GET"){return c0;}if(method==="HEAD"){return c0;}a=allow(a,c1);}if(path.charCodeAt(1)===97&&path.charCodeAt(2)===100&&path.charCodeAt(3)===109&&path.charCodeAt(4)===105&&path.charCodeAt(5)===110&&path.charCodeAt(6)===47&&7<=end){{let e0=path.indexOf("/",7);if(e0===-1)e0=end;if(e0>7){{if(end===e0){if(method==="GET"){let p0=path.slice(7,e0);if(p0.indexOf("%")!==-1&&(p0=decode(p0))===undefined)return BAD;return{found:true,data:c2,params:{"org":p0,}};}if(method==="HEAD"){let p0=path.slice(7,e0);if(p0.indexOf("%")!==-1&&(p0=decode(p0))===undefined)return BAD;return{found:true,data:c2,params:{"org":p0,}};}a=allow(a,c3);}if(path.charCodeAt(e0)===47&&path.charCodeAt(e0+1)===109&&path.charCodeAt(e0+2)===101&&path.charCodeAt(e0+3)===109&&path.charCodeAt(e0+4)===98&&path.charCodeAt(e0+5)===101&&path.charCodeAt(e0+6)===114&&path.charCodeAt(e0+7)===115&&path.charCodeAt(e0+8)===47&&e0+9<=end){{let e1=path.indexOf("/",e0+9);if(e1===-1)e1=end;if(e1>e0+9){{if(end===e1){if(method==="GET"){let p0=path.slice(7,e0);if(p0.indexOf("%")!==-1&&(p0=decode(p0))===undefined)return BAD;let p1=path.slice(e0+9,e1);if(p1.indexOf("%")!==-1&&(p1=decode(p1))===undefined)return BAD;return{found:true,data:c4,params:{"org":p0,"id":p1,}};}if(method==="HEAD"){let p0=path.slice(7,e0);if(p0.indexOf("%")!==-1&&(p0=decode(p0))===undefined)return BAD;let p1=path.slice(e0+9,e1);if(p1.indexOf("%")!==-1&&(p1=decode(p1))===undefined)return BAD;return{found:true,data:c4,params:{"org":p0,"id":p1,}};}a=allow(a,c5);}}}}}}}}}}if(0===length||path.charCodeAt(0)===47){if(method==="GET"){return{found:true,data:c6,params:{"rest":path.slice(0),}};}if(method==="HEAD"){return{found:true,data:c6,params:{"rest":path.slice(0),}};}a=allow(a,c7);}return a===undefined?NOT_FOUND:{found:false,status:405,allow:a.slice()};}},
	[{"found":true,"data":0,"params":{}},["GET","HEAD"],1,["GET","HEAD"],2,["GET","HEAD"],3,["GET","HEAD"]],
);
