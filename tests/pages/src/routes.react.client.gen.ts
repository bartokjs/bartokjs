// Written by the plugin for the routes, from the pages and the layouts.
// Do not edit: it is written again when they change.
/* eslint-disable */
// @ts-nocheck The finder below is generated JavaScript.
import "@vitejs/plugin-react/preamble";
import { matcher } from "@bartokjs/pages/client";

const l0 = () => import("./routes/layout.tsx");
const l1 = () => import("./routes/client/layout.tsx");
const l2 = () => import("./custom-routes/custom-layout-outer.tsx");
const l3 = () => import("./custom-routes/custom-layout-inner.tsx");
const l4 = () => import("./routes/guard/layout.tsx");
const l5 = () => import("./routes/head/layout.tsx");
const l6 = () => import("./routes/mutate/[org]/layout.tsx");
const l7 = () => import("./routes/nav/layout.tsx");
const l8 = () => import("./routes/query/layout.tsx");
const l9 = () => import("./routes/session/layout.tsx");
const l10 = () => import("./routes/stored/layout.tsx");
const l11 = () => import("./routes/theme/layout.tsx");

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
		page: () => import("./routes/404/deep/found.page.tsx"),
		data: false,
	},
	{
		layouts: [l0],
		page: () => import("./routes/404/deep/[...notFound].page.tsx"),
		data: true,
	},
	{
		layouts: [l0],
		page: () => import("./routes/before-route/links.page.tsx"),
		data: false,
	},
	{
		layouts: [l0],
		page: () => import("./routes/before-route/redirected.page.tsx"),
		data: false,
	},
	{
		layouts: [l0],
		page: () => import("./routes/before-route/rewritten.page.tsx"),
		data: false,
	},
	{
		layouts: [l0],
		page: () => import("./routes/blocker/(blocker).page.tsx"),
		data: false,
	},
	{
		layouts: [l0],
		page: () => import("./routes/blocker/elsewhere.page.tsx"),
		data: false,
	},
	{
		layouts: [l0, l1],
		page: () => import("./routes/client/(client).page.tsx"),
		data: false,
	},
	{
		layouts: [l0, l1],
		page: () => import("./routes/client/data.page.tsx"),
		data: true,
	},
	{
		layouts: [l0, l1],
		page: () => import("./routes/client/form.page.tsx"),
		data: false,
	},
	{
		layouts: [l0, l1],
		page: () => import("./routes/client/loaded/(loaded).page.tsx"),
		data: true,
	},
	{
		layouts: [l0, l1],
		page: () => import("./routes/client/loaded/stored.page.tsx"),
		data: "asked" as const,
	},
	{
		layouts: [l0, l1],
		page: () => import("./routes/client/stored.page.tsx"),
		data: false,
	},
	{
		layouts: [l0],
		page: () => import("./routes/conditional/(member)/(home).page.tsx"),
		data: true,
	},
	{
		layouts: [l0],
		page: () => import("./routes/conditional/(visitor)/(home).page.tsx"),
		data: false,
	},
	{
		layouts: [l0],
		page: () => import("./routes/conditional/(member)/back.page.tsx"),
		data: true,
	},
	{
		layouts: [l0],
		page: () => import("./routes/conditional/(visitor)/back.page.tsx"),
		data: false,
	},
	{
		layouts: [l0],
		page: () => import("./routes/conditional/(member)/shell.page.tsx"),
		data: true,
	},
	{
		layouts: [l0],
		page: () => import("./routes/conditional/(visitor)/shell.page.tsx"),
		data: false,
	},
	{
		layouts: [l0],
		page: () => import("./routes/css/(css).page.tsx"),
		data: false,
	},
	{
		layouts: [l2, l3],
		page: () => import("./custom-routes/custom-page.tsx"),
		data: true,
	},
	{
		layouts: [l0],
		page: () => import("./routes/error/(error).page.tsx"),
		data: true,
	},
	{
		layouts: [l0],
		page: () => import("./routes/error/intro.page.tsx"),
		data: false,
	},
	{
		layouts: [l0],
		page: () => import("./routes/error/render.page.tsx"),
		data: false,
	},
	{
		layouts: [l0],
		page: () => import("./routes/error/server-render.page.tsx"),
		data: true,
	},
	{
		layouts: [l0],
		page: () => import("./routes/form/(form).page.tsx"),
		data: false,
	},
	{
		layouts: [l0, l4],
		page: () => import("./routes/guard/(guard).page.tsx"),
		data: true,
	},
	{
		layouts: [l0],
		page: () => import("./routes/guard-links.page.tsx"),
		data: false,
	},
	{
		layouts: [l0, l4],
		page: () => import("./routes/guard/redirected.page.tsx"),
		data: true,
	},
	{
		layouts: [l0, l4],
		page: () => import("./routes/guard/rewritten.page.tsx"),
		data: true,
	},
	{
		layouts: [l0],
		page: () => import("./routes/guarded-catch-all/[...path].page.tsx"),
		data: true,
	},
	{
		layouts: [l0],
		page: () => import("./routes/hash-anchor/(hash-anchor).page.tsx"),
		data: false,
	},
	{
		layouts: [l0, l5],
		page: () => import("./routes/head/(head).page.tsx"),
		data: false,
	},
	{
		layouts: [l0, l5],
		page: () => import("./routes/head/elsewhere.page.tsx"),
		data: false,
	},
	{
		layouts: [l0],
		page: () => import("./routes/mutate/(mutate).page.tsx"),
		data: false,
	},
	{
		layouts: [l0],
		page: () => import("./routes/mutate/elsewhere/[org].page.tsx"),
		data: false,
	},
	{
		layouts: [l0, l6],
		page: () => import("./routes/mutate/[org]/(org).page.tsx"),
		data: true,
	},
	{
		layouts: [l0, l7],
		page: () => import("./routes/nav/(nav).page.tsx"),
		data: false,
	},
	{
		layouts: [l0, l7],
		page: () => import("./routes/nav/a.page.tsx"),
		data: true,
	},
	{
		layouts: [l0, l7],
		page: () => import("./routes/nav/b.page.tsx"),
		data: false,
	},
	{
		layouts: [l0, l7],
		page: () => import("./routes/nav/content.page.tsx"),
		data: false,
	},
	{
		layouts: [l0],
		page: () => import("./routes/new-layout/(new-layout).page.tsx"),
		data: false,
	},
	{
		layouts: [l0],
		page: () => import("./routes/non-ascii/😀.page.tsx"),
		data: false,
	},
	{
		layouts: [l0],
		page: () => import("./routes/page-params/dashed--[param]--end.page.tsx"),
		data: true,
	},
	{
		layouts: [l0],
		page: () => import("./routes/page-params/spread/[...rest].page.tsx"),
		data: true,
	},
	{
		layouts: [l0],
		page: () => import("./routes/page-params/[param].page.tsx"),
		data: true,
	},
	{
		layouts: [l0],
		page: () => import("./routes/prerendered/(prerendered).page.tsx"),
		data: true,
	},
	{
		layouts: [l0, l8],
		page: () => import("./routes/query/(query).page.tsx"),
		data: true,
	},
	{
		layouts: [l0, l8],
		page: () => import("./routes/query/client.page.tsx"),
		data: true,
	},
	{
		layouts: [l0, l8],
		page: () => import("./routes/query/dehydrated.page.tsx"),
		data: true,
	},
	{
		layouts: [l0],
		page: () => import("./routes/redirect/links.page.tsx"),
		data: false,
	},
	{
		layouts: [l0],
		page: () => import("./routes/redirect/shallow.page.tsx"),
		data: true,
	},
	{
		layouts: [l0],
		page: () => import("./routes/redirect/target.page.tsx"),
		data: false,
	},
	{
		layouts: [l0],
		page: () => import("./routes/refetch/(refetch).page.tsx"),
		data: true,
	},
	{
		layouts: [l0],
		page: () => import("./routes/request-context/(request-context).page.tsx"),
		data: true,
	},
	{
		layouts: [l0],
		page: () => import("./routes/request-context/elsewhere.page.tsx"),
		data: false,
	},
	{
		layouts: [l0, l9],
		page: () => import("./routes/session/(session).page.tsx"),
		data: true,
	},
	{
		layouts: [l0],
		page: () => import("./routes/sides/(sides).page.tsx"),
		data: true,
	},
	{
		layouts: [l0],
		page: () => import("./routes/status/(status).page.tsx"),
		data: true,
	},
	{
		layouts: [l0, l10],
		page: () => import("./routes/stored/(stored).page.tsx"),
		data: "asked" as const,
	},
	{
		layouts: [l0, l10],
		page: () => import("./routes/stored/cached.page.tsx"),
		data: "asked" as const,
	},
	{
		layouts: [l0, l10],
		page: () => import("./routes/stored/plain.page.tsx"),
		data: "waits" as const,
	},
	{
		layouts: [l0, l10],
		page: () => import("./routes/stored/same.page.tsx"),
		data: "asked" as const,
	},
	{
		layouts: [l0],
		page: () => import("./routes/stream/(stream).page.tsx"),
		data: false,
	},
	{
		layouts: [l0],
		page: () => import("./routes/stream/broken.page.tsx"),
		data: false,
	},
	{
		layouts: [l0],
		page: () => import("./routes/stream/broken-whole.page.tsx"),
		data: false,
	},
	{
		layouts: [l0],
		page: () => import("./routes/stream/slow.page.tsx"),
		data: true,
	},
	{
		layouts: [l0],
		page: () => import("./routes/stream/whole.page.tsx"),
		data: true,
	},
	{
		layouts: [l0, l11],
		page: () => import("./routes/theme/(theme).page.tsx"),
		data: false,
	},
	{
		layouts: [l0, l11],
		page: () => import("./routes/theme/client.page.tsx"),
		data: false,
	},
	{
		layouts: [l0, l11],
		page: () => import("./routes/theme/loaded.page.tsx"),
		data: false,
	},
	{
		layouts: [l0, l11],
		page: () => import("./routes/theme/other.page.tsx"),
		data: false,
	},
	{
		layouts: [l0],
		page: () => import("./routes/title.page.tsx"),
		data: false,
	},
	{
		layouts: [l0],
		page: () => import("./routes/use-id/(use-id).page.tsx"),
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
	function (NOT_FOUND, BAD, decode, allow, constants) {const[c0,c1,c2,c3,c4,c5,c6,c7,c8,c9,c10,c11,c12,c13,c14,c15,c16,c17,c18,c19,c20,c21,c22,c23,c24,c25,c26,c27,c28,c29,c30,c31,c32,c33,c34,c35,c36,c37,c38,c39,c40,c41,c42,c43,c44,c45,c46,c47,c48,c49,c50,c51,c52,c53,c54,c55,c56,c57,c58,c59,c60,c61,c62,c63,c64,c65,c66,c67,c68,c69,c70,c71,c72,c73,c74,c75,c76,c77,c78,c79,c80,c81,c82,c83,c84,c85,c86,c87,c88,c89,c90,c91,c92,c93,c94,c95,c96,c97,c98,c99,c100,c101,c102,c103,c104,c105,c106,c107,c108,c109,c110,c111,c112,c113,c114,c115,c116,c117,c118,c119,c120,c121,c122,c123,c124,c125,c126,c127,c128,c129,c130,c131,c132,c133,c134,c135,c136,c137,c138,c139,c140,c141,c142,c143,c144,c145]=constants;let a;function n0(method,path,length,end){switch(path.charCodeAt(2)){case 101:if(path.charCodeAt(3)===115&&path.charCodeAt(4)===115&&path.charCodeAt(5)===105&&path.charCodeAt(6)===111&&path.charCodeAt(7)===110){if(end===8){if(method==="GET"){return c108;}if(method==="HEAD"){return c108;}a=allow(a,c109);}}break;case 105:if(path.charCodeAt(3)===100&&path.charCodeAt(4)===101&&path.charCodeAt(5)===115){if(end===6){if(method==="GET"){return c110;}if(method==="HEAD"){return c110;}a=allow(a,c111);}}break;case 116:{switch(path.charCodeAt(3)){case 97:if(path.charCodeAt(4)===116&&path.charCodeAt(5)===117&&path.charCodeAt(6)===115){if(end===7){if(method==="GET"){return c112;}if(method==="HEAD"){return c112;}a=allow(a,c113);}}break;case 111:if(path.charCodeAt(4)===114&&path.charCodeAt(5)===101&&path.charCodeAt(6)===100){if(end===7){if(method==="GET"){return c114;}if(method==="HEAD"){return c114;}a=allow(a,c115);}if(path.charCodeAt(7)===47&&8<=end){switch(path.charCodeAt(8)){case 99:if(path.charCodeAt(9)===97&&path.charCodeAt(10)===99&&path.charCodeAt(11)===104&&path.charCodeAt(12)===101&&path.charCodeAt(13)===100){if(end===14){if(method==="GET"){return c116;}if(method==="HEAD"){return c116;}a=allow(a,c117);}}break;case 112:if(path.charCodeAt(9)===108&&path.charCodeAt(10)===97&&path.charCodeAt(11)===105&&path.charCodeAt(12)===110){if(end===13){if(method==="GET"){return c118;}if(method==="HEAD"){return c118;}a=allow(a,c119);}}break;case 115:if(path.charCodeAt(9)===97&&path.charCodeAt(10)===109&&path.charCodeAt(11)===101){if(end===12){if(method==="GET"){return c120;}if(method==="HEAD"){return c120;}a=allow(a,c121);}}break;}}}break;case 114:if(path.charCodeAt(4)===101&&path.charCodeAt(5)===97&&path.charCodeAt(6)===109){if(end===7){if(method==="GET"){return c122;}if(method==="HEAD"){return c122;}a=allow(a,c123);}if(path.charCodeAt(7)===47&&8<=end){switch(path.charCodeAt(8)){case 98:if(path.charCodeAt(9)===114&&path.charCodeAt(10)===111&&path.charCodeAt(11)===107&&path.charCodeAt(12)===101&&path.charCodeAt(13)===110){if(end===14){if(method==="GET"){return c124;}if(method==="HEAD"){return c124;}a=allow(a,c125);}if(path.charCodeAt(14)===45&&path.charCodeAt(15)===119&&path.charCodeAt(16)===104&&path.charCodeAt(17)===111&&path.charCodeAt(18)===108&&path.charCodeAt(19)===101){if(end===20){if(method==="GET"){return c126;}if(method==="HEAD"){return c126;}a=allow(a,c127);}}}break;case 115:if(path.charCodeAt(9)===108&&path.charCodeAt(10)===111&&path.charCodeAt(11)===119){if(end===12){if(method==="GET"){return c128;}if(method==="HEAD"){return c128;}a=allow(a,c129);}}break;case 119:if(path.charCodeAt(9)===104&&path.charCodeAt(10)===111&&path.charCodeAt(11)===108&&path.charCodeAt(12)===101){if(end===13){if(method==="GET"){return c130;}if(method==="HEAD"){return c130;}a=allow(a,c131);}}break;}}}break;}}break;}}function n1(method,path,length,end){switch(path.charCodeAt(2)){case 108:if(path.charCodeAt(3)===105&&path.charCodeAt(4)===101&&path.charCodeAt(5)===110&&path.charCodeAt(6)===116){if(end===7){if(method==="GET"){return c16;}if(method==="HEAD"){return c16;}a=allow(a,c17);}if(path.charCodeAt(7)===47&&8<=end){switch(path.charCodeAt(8)){case 100:if(path.charCodeAt(9)===97&&path.charCodeAt(10)===116&&path.charCodeAt(11)===97){if(end===12){if(method==="GET"){return c18;}if(method==="HEAD"){return c18;}a=allow(a,c19);}}break;case 102:if(path.charCodeAt(9)===111&&path.charCodeAt(10)===114&&path.charCodeAt(11)===109){if(end===12){if(method==="GET"){return c20;}if(method==="HEAD"){return c20;}a=allow(a,c21);}}break;case 108:if(path.charCodeAt(9)===111&&path.charCodeAt(10)===97&&path.charCodeAt(11)===100&&path.charCodeAt(12)===101&&path.charCodeAt(13)===100){if(end===14){if(method==="GET"){return c22;}if(method==="HEAD"){return c22;}a=allow(a,c23);}if(path.charCodeAt(14)===47&&path.charCodeAt(15)===115&&path.charCodeAt(16)===116&&path.charCodeAt(17)===111&&path.charCodeAt(18)===114&&path.charCodeAt(19)===101&&path.charCodeAt(20)===100){if(end===21){if(method==="GET"){return c24;}if(method==="HEAD"){return c24;}a=allow(a,c25);}}}break;case 115:if(path.charCodeAt(9)===116&&path.charCodeAt(10)===111&&path.charCodeAt(11)===114&&path.charCodeAt(12)===101&&path.charCodeAt(13)===100){if(end===14){if(method==="GET"){return c26;}if(method==="HEAD"){return c26;}a=allow(a,c27);}}break;}}}break;case 111:if(path.charCodeAt(3)===110&&path.charCodeAt(4)===100&&path.charCodeAt(5)===105&&path.charCodeAt(6)===116&&path.charCodeAt(7)===105&&path.charCodeAt(8)===111&&path.charCodeAt(9)===110&&path.charCodeAt(10)===97&&path.charCodeAt(11)===108){if(end===12){if(method==="GET"){return c28;}if(method==="HEAD"){return c28;}a=allow(a,c29);}if(path.charCodeAt(12)===47&&13<=end){switch(path.charCodeAt(13)){case 98:if(path.charCodeAt(14)===97&&path.charCodeAt(15)===99&&path.charCodeAt(16)===107){if(end===17){if(method==="GET"){return c30;}if(method==="HEAD"){return c30;}a=allow(a,c31);}}break;case 115:if(path.charCodeAt(14)===104&&path.charCodeAt(15)===101&&path.charCodeAt(16)===108&&path.charCodeAt(17)===108){if(end===18){if(method==="GET"){return c32;}if(method==="HEAD"){return c32;}a=allow(a,c33);}}break;}}}break;case 115:if(path.charCodeAt(3)===115){if(end===4){if(method==="GET"){return c34;}if(method==="HEAD"){return c34;}a=allow(a,c35);}}break;case 117:if(path.charCodeAt(3)===115&&path.charCodeAt(4)===116&&path.charCodeAt(5)===111&&path.charCodeAt(6)===109){if(end===7){if(method==="GET"){return c36;}if(method==="HEAD"){return c36;}a=allow(a,c37);}}break;}}function n2(method,path,length,end){switch(path.charCodeAt(2)){case 97:if(path.charCodeAt(3)===103&&path.charCodeAt(4)===101&&path.charCodeAt(5)===45&&path.charCodeAt(6)===112&&path.charCodeAt(7)===97&&path.charCodeAt(8)===114&&path.charCodeAt(9)===97&&path.charCodeAt(10)===109&&path.charCodeAt(11)===115&&path.charCodeAt(12)===47&&13<=end){switch(path.charCodeAt(13)){case 100:if(path.charCodeAt(14)===97&&path.charCodeAt(15)===115&&path.charCodeAt(16)===104&&path.charCodeAt(17)===101&&path.charCodeAt(18)===100&&path.charCodeAt(19)===47&&20<=end){{let e2=path.indexOf("/",20);if(e2===-1)e2=end;if(e2>20){{if(path.charCodeAt(e2)===47&&path.charCodeAt(e2+1)===101&&path.charCodeAt(e2+2)===110&&path.charCodeAt(e2+3)===100){if(end===e2+4){if(method==="GET"){let p0=path.slice(20,e2);if(p0.indexOf("%")!==-1&&(p0=decode(p0))===undefined)return BAD;return{found:true,data:c82,params:{"param":p0,}};}if(method==="HEAD"){let p0=path.slice(20,e2);if(p0.indexOf("%")!==-1&&(p0=decode(p0))===undefined)return BAD;return{found:true,data:c82,params:{"param":p0,}};}a=allow(a,c83);}}}}}}break;case 115:if(path.charCodeAt(14)===112&&path.charCodeAt(15)===114&&path.charCodeAt(16)===101&&path.charCodeAt(17)===97&&path.charCodeAt(18)===100){if(19===length||path.charCodeAt(19)===47){if(method==="GET"){return{found:true,data:c84,params:{"rest":path.slice(19),}};}if(method==="HEAD"){return{found:true,data:c84,params:{"rest":path.slice(19),}};}a=allow(a,c85);}}break;}{let e3=path.indexOf("/",13);if(e3===-1)e3=end;if(e3>13){{if(end===e3){if(method==="GET"){let p0=path.slice(13,e3);if(p0.indexOf("%")!==-1&&(p0=decode(p0))===undefined)return BAD;return{found:true,data:c86,params:{"param":p0,}};}if(method==="HEAD"){let p0=path.slice(13,e3);if(p0.indexOf("%")!==-1&&(p0=decode(p0))===undefined)return BAD;return{found:true,data:c86,params:{"param":p0,}};}a=allow(a,c87);}}}}}break;case 114:if(path.charCodeAt(3)===101&&path.charCodeAt(4)===114&&path.charCodeAt(5)===101&&path.charCodeAt(6)===110&&path.charCodeAt(7)===100&&path.charCodeAt(8)===101&&path.charCodeAt(9)===114&&path.charCodeAt(10)===101&&path.charCodeAt(11)===100){if(end===12){if(method==="GET"){return c88;}if(method==="HEAD"){return c88;}a=allow(a,c89);}}break;}}function n3(method,path,length,end){switch(path.charCodeAt(3)){case 100:if(path.charCodeAt(4)===105&&path.charCodeAt(5)===114&&path.charCodeAt(6)===101&&path.charCodeAt(7)===99&&path.charCodeAt(8)===116&&path.charCodeAt(9)===47&&10<=end){switch(path.charCodeAt(10)){case 108:if(path.charCodeAt(11)===105&&path.charCodeAt(12)===110&&path.charCodeAt(13)===107&&path.charCodeAt(14)===115){if(end===15){if(method==="GET"){return c96;}if(method==="HEAD"){return c96;}a=allow(a,c97);}}break;case 115:if(path.charCodeAt(11)===104&&path.charCodeAt(12)===97&&path.charCodeAt(13)===108&&path.charCodeAt(14)===108&&path.charCodeAt(15)===111&&path.charCodeAt(16)===119){if(end===17){if(method==="GET"){return c98;}if(method==="HEAD"){return c98;}a=allow(a,c99);}}break;case 116:if(path.charCodeAt(11)===97&&path.charCodeAt(12)===114&&path.charCodeAt(13)===103&&path.charCodeAt(14)===101&&path.charCodeAt(15)===116){if(end===16){if(method==="GET"){return c100;}if(method==="HEAD"){return c100;}a=allow(a,c101);}}break;}}break;case 102:if(path.charCodeAt(4)===101&&path.charCodeAt(5)===116&&path.charCodeAt(6)===99&&path.charCodeAt(7)===104){if(end===8){if(method==="GET"){return c102;}if(method==="HEAD"){return c102;}a=allow(a,c103);}}break;case 113:if(path.charCodeAt(4)===117&&path.charCodeAt(5)===101&&path.charCodeAt(6)===115&&path.charCodeAt(7)===116&&path.charCodeAt(8)===45&&path.charCodeAt(9)===99&&path.charCodeAt(10)===111&&path.charCodeAt(11)===110&&path.charCodeAt(12)===116&&path.charCodeAt(13)===101&&path.charCodeAt(14)===120&&path.charCodeAt(15)===116){if(end===16){if(method==="GET"){return c104;}if(method==="HEAD"){return c104;}a=allow(a,c105);}if(path.charCodeAt(16)===47&&path.charCodeAt(17)===101&&path.charCodeAt(18)===108&&path.charCodeAt(19)===115&&path.charCodeAt(20)===101&&path.charCodeAt(21)===119&&path.charCodeAt(22)===104&&path.charCodeAt(23)===101&&path.charCodeAt(24)===114&&path.charCodeAt(25)===101){if(end===26){if(method==="GET"){return c106;}if(method==="HEAD"){return c106;}a=allow(a,c107);}}}break;}}function n4(method,path,length,end){switch(path.charCodeAt(2)){case 101:if(path.charCodeAt(3)===102&&path.charCodeAt(4)===111&&path.charCodeAt(5)===114&&path.charCodeAt(6)===101&&path.charCodeAt(7)===45&&path.charCodeAt(8)===114&&path.charCodeAt(9)===111&&path.charCodeAt(10)===117&&path.charCodeAt(11)===116&&path.charCodeAt(12)===101&&path.charCodeAt(13)===47&&14<=end){switch(path.charCodeAt(14)){case 108:if(path.charCodeAt(15)===105&&path.charCodeAt(16)===110&&path.charCodeAt(17)===107&&path.charCodeAt(18)===115){if(end===19){if(method==="GET"){return c6;}if(method==="HEAD"){return c6;}a=allow(a,c7);}}break;case 114:if(path.charCodeAt(15)===101){switch(path.charCodeAt(16)){case 100:if(path.charCodeAt(17)===105&&path.charCodeAt(18)===114&&path.charCodeAt(19)===101&&path.charCodeAt(20)===99&&path.charCodeAt(21)===116&&path.charCodeAt(22)===101&&path.charCodeAt(23)===100){if(end===24){if(method==="GET"){return c8;}if(method==="HEAD"){return c8;}a=allow(a,c9);}}break;case 119:if(path.charCodeAt(17)===114&&path.charCodeAt(18)===105&&path.charCodeAt(19)===116&&path.charCodeAt(20)===116&&path.charCodeAt(21)===101&&path.charCodeAt(22)===110){if(end===23){if(method==="GET"){return c10;}if(method==="HEAD"){return c10;}a=allow(a,c11);}}break;}}break;}}break;case 108:if(path.charCodeAt(3)===111&&path.charCodeAt(4)===99&&path.charCodeAt(5)===107&&path.charCodeAt(6)===101&&path.charCodeAt(7)===114){if(end===8){if(method==="GET"){return c12;}if(method==="HEAD"){return c12;}a=allow(a,c13);}if(path.charCodeAt(8)===47&&path.charCodeAt(9)===101&&path.charCodeAt(10)===108&&path.charCodeAt(11)===115&&path.charCodeAt(12)===101&&path.charCodeAt(13)===119&&path.charCodeAt(14)===104&&path.charCodeAt(15)===101&&path.charCodeAt(16)===114&&path.charCodeAt(17)===101){if(end===18){if(method==="GET"){return c14;}if(method==="HEAD"){return c14;}a=allow(a,c15);}}}break;}}function n5(method,path,length,end){switch(path.charCodeAt(2)){case 97:if(path.charCodeAt(3)===118){if(end===4){if(method==="GET"){return c70;}if(method==="HEAD"){return c70;}a=allow(a,c71);}if(path.charCodeAt(4)===47&&5<=end){switch(path.charCodeAt(5)){case 97:{if(end===6){if(method==="GET"){return c72;}if(method==="HEAD"){return c72;}a=allow(a,c73);}}break;case 98:{if(end===6){if(method==="GET"){return c74;}if(method==="HEAD"){return c74;}a=allow(a,c75);}}break;case 99:if(path.charCodeAt(6)===111&&path.charCodeAt(7)===110&&path.charCodeAt(8)===116&&path.charCodeAt(9)===101&&path.charCodeAt(10)===110&&path.charCodeAt(11)===116){if(end===12){if(method==="GET"){return c76;}if(method==="HEAD"){return c76;}a=allow(a,c77);}}break;}}}break;case 101:if(path.charCodeAt(3)===119&&path.charCodeAt(4)===45&&path.charCodeAt(5)===108&&path.charCodeAt(6)===97&&path.charCodeAt(7)===121&&path.charCodeAt(8)===111&&path.charCodeAt(9)===117&&path.charCodeAt(10)===116){if(end===11){if(method==="GET"){return c78;}if(method==="HEAD"){return c78;}a=allow(a,c79);}}break;case 111:if(path.charCodeAt(3)===110&&path.charCodeAt(4)===45&&path.charCodeAt(5)===97&&path.charCodeAt(6)===115&&path.charCodeAt(7)===99&&path.charCodeAt(8)===105&&path.charCodeAt(9)===105&&path.charCodeAt(10)===47&&path.charCodeAt(11)===37&&path.charCodeAt(12)===70&&path.charCodeAt(13)===48&&path.charCodeAt(14)===37&&path.charCodeAt(15)===57&&path.charCodeAt(16)===70&&path.charCodeAt(17)===37&&path.charCodeAt(18)===57&&path.charCodeAt(19)===56&&path.charCodeAt(20)===37&&path.charCodeAt(21)===56&&path.charCodeAt(22)===48){if(end===23){if(method==="GET"){return c80;}if(method==="HEAD"){return c80;}a=allow(a,c81);}}break;}}function n6(method,path,length,end){if(end===1){if(method==="GET"){return c0;}if(method==="HEAD"){return c0;}a=allow(a,c1);}switch(path.charCodeAt(1)){case 52:if(path.charCodeAt(2)===48&&path.charCodeAt(3)===52&&path.charCodeAt(4)===47&&path.charCodeAt(5)===100&&path.charCodeAt(6)===101&&path.charCodeAt(7)===101&&path.charCodeAt(8)===112){if(path.charCodeAt(9)===47&&path.charCodeAt(10)===102&&path.charCodeAt(11)===111&&path.charCodeAt(12)===117&&path.charCodeAt(13)===110&&path.charCodeAt(14)===100){if(end===15){if(method==="GET"){return c2;}if(method==="HEAD"){return c2;}a=allow(a,c3);}}if(9===length||path.charCodeAt(9)===47){if(method==="GET"){return{found:true,data:c4,params:{"notFound":path.slice(9),}};}if(method==="HEAD"){return{found:true,data:c4,params:{"notFound":path.slice(9),}};}a=allow(a,c5);}}break;case 98:{const r=n4(method,path,length,end);if(r!==undefined)return r;}break;case 99:{const r=n1(method,path,length,end);if(r!==undefined)return r;}break;case 101:if(path.charCodeAt(2)===114&&path.charCodeAt(3)===114&&path.charCodeAt(4)===111&&path.charCodeAt(5)===114){if(end===6){if(method==="GET"){return c38;}if(method==="HEAD"){return c38;}a=allow(a,c39);}if(path.charCodeAt(6)===47&&7<=end){switch(path.charCodeAt(7)){case 105:if(path.charCodeAt(8)===110&&path.charCodeAt(9)===116&&path.charCodeAt(10)===114&&path.charCodeAt(11)===111){if(end===12){if(method==="GET"){return c40;}if(method==="HEAD"){return c40;}a=allow(a,c41);}}break;case 114:if(path.charCodeAt(8)===101&&path.charCodeAt(9)===110&&path.charCodeAt(10)===100&&path.charCodeAt(11)===101&&path.charCodeAt(12)===114){if(end===13){if(method==="GET"){return c42;}if(method==="HEAD"){return c42;}a=allow(a,c43);}}break;case 115:if(path.charCodeAt(8)===101&&path.charCodeAt(9)===114&&path.charCodeAt(10)===118&&path.charCodeAt(11)===101&&path.charCodeAt(12)===114&&path.charCodeAt(13)===45&&path.charCodeAt(14)===114&&path.charCodeAt(15)===101&&path.charCodeAt(16)===110&&path.charCodeAt(17)===100&&path.charCodeAt(18)===101&&path.charCodeAt(19)===114){if(end===20){if(method==="GET"){return c44;}if(method==="HEAD"){return c44;}a=allow(a,c45);}}break;}}}break;case 102:if(path.charCodeAt(2)===111&&path.charCodeAt(3)===114&&path.charCodeAt(4)===109){if(end===5){if(method==="GET"){return c46;}if(method==="HEAD"){return c46;}a=allow(a,c47);}}break;case 103:if(path.charCodeAt(2)===117&&path.charCodeAt(3)===97&&path.charCodeAt(4)===114&&path.charCodeAt(5)===100){if(end===6){if(method==="GET"){return c48;}if(method==="HEAD"){return c48;}a=allow(a,c49);}switch(path.charCodeAt(6)){case 45:if(path.charCodeAt(7)===108&&path.charCodeAt(8)===105&&path.charCodeAt(9)===110&&path.charCodeAt(10)===107&&path.charCodeAt(11)===115){if(end===12){if(method==="GET"){return c50;}if(method==="HEAD"){return c50;}a=allow(a,c51);}}break;case 47:if(path.charCodeAt(7)===114&&path.charCodeAt(8)===101){switch(path.charCodeAt(9)){case 100:if(path.charCodeAt(10)===105&&path.charCodeAt(11)===114&&path.charCodeAt(12)===101&&path.charCodeAt(13)===99&&path.charCodeAt(14)===116&&path.charCodeAt(15)===101&&path.charCodeAt(16)===100){if(end===17){if(method==="GET"){return c52;}if(method==="HEAD"){return c52;}a=allow(a,c53);}}break;case 119:if(path.charCodeAt(10)===114&&path.charCodeAt(11)===105&&path.charCodeAt(12)===116&&path.charCodeAt(13)===116&&path.charCodeAt(14)===101&&path.charCodeAt(15)===110){if(end===16){if(method==="GET"){return c54;}if(method==="HEAD"){return c54;}a=allow(a,c55);}}break;}}break;case 101:if(path.charCodeAt(7)===100&&path.charCodeAt(8)===45&&path.charCodeAt(9)===99&&path.charCodeAt(10)===97&&path.charCodeAt(11)===116&&path.charCodeAt(12)===99&&path.charCodeAt(13)===104&&path.charCodeAt(14)===45&&path.charCodeAt(15)===97&&path.charCodeAt(16)===108&&path.charCodeAt(17)===108){if(18===length||path.charCodeAt(18)===47){if(method==="GET"){return{found:true,data:c56,params:{"path":path.slice(18),}};}if(method==="HEAD"){return{found:true,data:c56,params:{"path":path.slice(18),}};}a=allow(a,c57);}}break;}}break;case 104:{switch(path.charCodeAt(2)){case 97:if(path.charCodeAt(3)===115&&path.charCodeAt(4)===104&&path.charCodeAt(5)===45&&path.charCodeAt(6)===97&&path.charCodeAt(7)===110&&path.charCodeAt(8)===99&&path.charCodeAt(9)===104&&path.charCodeAt(10)===111&&path.charCodeAt(11)===114){if(end===12){if(method==="GET"){return c58;}if(method==="HEAD"){return c58;}a=allow(a,c59);}}break;case 101:if(path.charCodeAt(3)===97&&path.charCodeAt(4)===100){if(end===5){if(method==="GET"){return c60;}if(method==="HEAD"){return c60;}a=allow(a,c61);}if(path.charCodeAt(5)===47&&path.charCodeAt(6)===101&&path.charCodeAt(7)===108&&path.charCodeAt(8)===115&&path.charCodeAt(9)===101&&path.charCodeAt(10)===119&&path.charCodeAt(11)===104&&path.charCodeAt(12)===101&&path.charCodeAt(13)===114&&path.charCodeAt(14)===101){if(end===15){if(method==="GET"){return c62;}if(method==="HEAD"){return c62;}a=allow(a,c63);}}}break;}}break;case 109:if(path.charCodeAt(2)===117&&path.charCodeAt(3)===116&&path.charCodeAt(4)===97&&path.charCodeAt(5)===116&&path.charCodeAt(6)===101){if(end===7){if(method==="GET"){return c64;}if(method==="HEAD"){return c64;}a=allow(a,c65);}if(path.charCodeAt(7)===47&&8<=end){if(path.charCodeAt(8)===101&&path.charCodeAt(9)===108&&path.charCodeAt(10)===115&&path.charCodeAt(11)===101&&path.charCodeAt(12)===119&&path.charCodeAt(13)===104&&path.charCodeAt(14)===101&&path.charCodeAt(15)===114&&path.charCodeAt(16)===101&&path.charCodeAt(17)===47&&18<=end){{let e0=path.indexOf("/",18);if(e0===-1)e0=end;if(e0>18){{if(end===e0){if(method==="GET"){let p0=path.slice(18,e0);if(p0.indexOf("%")!==-1&&(p0=decode(p0))===undefined)return BAD;return{found:true,data:c66,params:{"org":p0,}};}if(method==="HEAD"){let p0=path.slice(18,e0);if(p0.indexOf("%")!==-1&&(p0=decode(p0))===undefined)return BAD;return{found:true,data:c66,params:{"org":p0,}};}a=allow(a,c67);}}}}}{let e1=path.indexOf("/",8);if(e1===-1)e1=end;if(e1>8){{if(end===e1){if(method==="GET"){let p0=path.slice(8,e1);if(p0.indexOf("%")!==-1&&(p0=decode(p0))===undefined)return BAD;return{found:true,data:c68,params:{"org":p0,}};}if(method==="HEAD"){let p0=path.slice(8,e1);if(p0.indexOf("%")!==-1&&(p0=decode(p0))===undefined)return BAD;return{found:true,data:c68,params:{"org":p0,}};}a=allow(a,c69);}}}}}}break;case 110:{const r=n5(method,path,length,end);if(r!==undefined)return r;}break;case 112:{const r=n2(method,path,length,end);if(r!==undefined)return r;}break;case 113:if(path.charCodeAt(2)===117&&path.charCodeAt(3)===101&&path.charCodeAt(4)===114&&path.charCodeAt(5)===121){if(end===6){if(method==="GET"){return c90;}if(method==="HEAD"){return c90;}a=allow(a,c91);}if(path.charCodeAt(6)===47&&7<=end){switch(path.charCodeAt(7)){case 99:if(path.charCodeAt(8)===108&&path.charCodeAt(9)===105&&path.charCodeAt(10)===101&&path.charCodeAt(11)===110&&path.charCodeAt(12)===116){if(end===13){if(method==="GET"){return c92;}if(method==="HEAD"){return c92;}a=allow(a,c93);}}break;case 100:if(path.charCodeAt(8)===101&&path.charCodeAt(9)===104&&path.charCodeAt(10)===121&&path.charCodeAt(11)===100&&path.charCodeAt(12)===114&&path.charCodeAt(13)===97&&path.charCodeAt(14)===116&&path.charCodeAt(15)===101&&path.charCodeAt(16)===100){if(end===17){if(method==="GET"){return c94;}if(method==="HEAD"){return c94;}a=allow(a,c95);}}break;}}}break;case 114:if(path.charCodeAt(2)===101){const r=n3(method,path,length,end);if(r!==undefined)return r;}break;case 115:{const r=n0(method,path,length,end);if(r!==undefined)return r;}break;case 116:{switch(path.charCodeAt(2)){case 104:if(path.charCodeAt(3)===101&&path.charCodeAt(4)===109&&path.charCodeAt(5)===101){if(end===6){if(method==="GET"){return c132;}if(method==="HEAD"){return c132;}a=allow(a,c133);}if(path.charCodeAt(6)===47&&7<=end){switch(path.charCodeAt(7)){case 99:if(path.charCodeAt(8)===108&&path.charCodeAt(9)===105&&path.charCodeAt(10)===101&&path.charCodeAt(11)===110&&path.charCodeAt(12)===116){if(end===13){if(method==="GET"){return c134;}if(method==="HEAD"){return c134;}a=allow(a,c135);}}break;case 108:if(path.charCodeAt(8)===111&&path.charCodeAt(9)===97&&path.charCodeAt(10)===100&&path.charCodeAt(11)===101&&path.charCodeAt(12)===100){if(end===13){if(method==="GET"){return c136;}if(method==="HEAD"){return c136;}a=allow(a,c137);}}break;case 111:if(path.charCodeAt(8)===116&&path.charCodeAt(9)===104&&path.charCodeAt(10)===101&&path.charCodeAt(11)===114){if(end===12){if(method==="GET"){return c138;}if(method==="HEAD"){return c138;}a=allow(a,c139);}}break;}}}break;case 105:if(path.charCodeAt(3)===116&&path.charCodeAt(4)===108&&path.charCodeAt(5)===101){if(end===6){if(method==="GET"){return c140;}if(method==="HEAD"){return c140;}a=allow(a,c141);}}break;}}break;case 117:if(path.charCodeAt(2)===115&&path.charCodeAt(3)===101&&path.charCodeAt(4)===45&&path.charCodeAt(5)===105&&path.charCodeAt(6)===100){if(end===7){if(method==="GET"){return c142;}if(method==="HEAD"){return c142;}a=allow(a,c143);}}break;}}return function find(method,path){const length=path.length;let end=length;while(end>1&&path.charCodeAt(end-1)===47)end--;a=undefined;if(path.charCodeAt(0)===47&&1<=end){const r=n6(method,path,length,end);if(r!==undefined)return r;}if(0===length||path.charCodeAt(0)===47){if(method==="GET"){return{found:true,data:c144,params:{"notFound":path.slice(0),}};}if(method==="HEAD"){return{found:true,data:c144,params:{"notFound":path.slice(0),}};}a=allow(a,c145);}return a===undefined?NOT_FOUND:{found:false,status:405,allow:a.slice()};}},
	[{"found":true,"data":0,"params":{}},["GET","HEAD"],{"found":true,"data":1,"params":{}},["GET","HEAD"],2,["GET","HEAD"],{"found":true,"data":3,"params":{}},["GET","HEAD"],{"found":true,"data":4,"params":{}},["GET","HEAD"],{"found":true,"data":5,"params":{}},["GET","HEAD"],{"found":true,"data":6,"params":{}},["GET","HEAD"],{"found":true,"data":7,"params":{}},["GET","HEAD"],{"found":true,"data":8,"params":{}},["GET","HEAD"],{"found":true,"data":9,"params":{}},["GET","HEAD"],{"found":true,"data":10,"params":{}},["GET","HEAD"],{"found":true,"data":11,"params":{}},["GET","HEAD"],{"found":true,"data":12,"params":{}},["GET","HEAD"],{"found":true,"data":13,"params":{}},["GET","HEAD"],{"found":true,"data":14,"params":{}},["GET","HEAD"],{"found":true,"data":16,"params":{}},["GET","HEAD"],{"found":true,"data":18,"params":{}},["GET","HEAD"],{"found":true,"data":20,"params":{}},["GET","HEAD"],{"found":true,"data":21,"params":{}},["GET","HEAD"],{"found":true,"data":22,"params":{}},["GET","HEAD"],{"found":true,"data":23,"params":{}},["GET","HEAD"],{"found":true,"data":24,"params":{}},["GET","HEAD"],{"found":true,"data":25,"params":{}},["GET","HEAD"],{"found":true,"data":26,"params":{}},["GET","HEAD"],{"found":true,"data":27,"params":{}},["GET","HEAD"],{"found":true,"data":28,"params":{}},["GET","HEAD"],{"found":true,"data":29,"params":{}},["GET","HEAD"],{"found":true,"data":30,"params":{}},["GET","HEAD"],31,["GET","HEAD"],{"found":true,"data":32,"params":{}},["GET","HEAD"],{"found":true,"data":33,"params":{}},["GET","HEAD"],{"found":true,"data":34,"params":{}},["GET","HEAD"],{"found":true,"data":35,"params":{}},["GET","HEAD"],36,["GET","HEAD"],37,["GET","HEAD"],{"found":true,"data":38,"params":{}},["GET","HEAD"],{"found":true,"data":39,"params":{}},["GET","HEAD"],{"found":true,"data":40,"params":{}},["GET","HEAD"],{"found":true,"data":41,"params":{}},["GET","HEAD"],{"found":true,"data":42,"params":{}},["GET","HEAD"],{"found":true,"data":43,"params":{}},["GET","HEAD"],44,["GET","HEAD"],45,["GET","HEAD"],46,["GET","HEAD"],{"found":true,"data":47,"params":{}},["GET","HEAD"],{"found":true,"data":48,"params":{}},["GET","HEAD"],{"found":true,"data":49,"params":{}},["GET","HEAD"],{"found":true,"data":50,"params":{}},["GET","HEAD"],{"found":true,"data":51,"params":{}},["GET","HEAD"],{"found":true,"data":52,"params":{}},["GET","HEAD"],{"found":true,"data":53,"params":{}},["GET","HEAD"],{"found":true,"data":54,"params":{}},["GET","HEAD"],{"found":true,"data":55,"params":{}},["GET","HEAD"],{"found":true,"data":56,"params":{}},["GET","HEAD"],{"found":true,"data":57,"params":{}},["GET","HEAD"],{"found":true,"data":58,"params":{}},["GET","HEAD"],{"found":true,"data":59,"params":{}},["GET","HEAD"],{"found":true,"data":60,"params":{}},["GET","HEAD"],{"found":true,"data":61,"params":{}},["GET","HEAD"],{"found":true,"data":62,"params":{}},["GET","HEAD"],{"found":true,"data":63,"params":{}},["GET","HEAD"],{"found":true,"data":64,"params":{}},["GET","HEAD"],{"found":true,"data":65,"params":{}},["GET","HEAD"],{"found":true,"data":66,"params":{}},["GET","HEAD"],{"found":true,"data":67,"params":{}},["GET","HEAD"],{"found":true,"data":68,"params":{}},["GET","HEAD"],{"found":true,"data":69,"params":{}},["GET","HEAD"],{"found":true,"data":70,"params":{}},["GET","HEAD"],{"found":true,"data":71,"params":{}},["GET","HEAD"],{"found":true,"data":72,"params":{}},["GET","HEAD"],{"found":true,"data":73,"params":{}},["GET","HEAD"],{"found":true,"data":74,"params":{}},["GET","HEAD"],75,["GET","HEAD"]],
);
