// The app's own services for the browser, as `clientServices` names them.
export default function services() {
	return { tenant: { name: "the browser's" }, inBrowser: true as const };
}
