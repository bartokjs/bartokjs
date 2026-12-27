// The HTML of the pages of `src/routes/markup`, which only their loads
// import: the browser is sent none of this module. The tests look for the
// phrases, in the documents and in the files that are built for the
// browser.

export const BODY_PHRASE = "An article that the server made";
export const BODY =
	`<h2>${BODY_PHRASE}</h2>` +
	// What a browser writes back otherwise than it was sent: an entity, an
	// attribute without quotes, a letter that is no ASCII.
	`<p class=lead>Salt &amp; pepper, <em>ağır</em> &#38; "quoted".</p>` +
	`<p><a id="inside" href="/markup/other">To the other article</a></p>`;

export const ASIDE_PHRASE = "An aside that nothing showed at first";
/** What would end a script, and begin one, were it written as it is. */
export const ASIDE_TITLE = "</script><script>window.bad = true</script>";
export const ASIDE = `<p title="${ASIDE_TITLE}">${ASIDE_PHRASE}</p>`;

export const OTHER_PHRASE = "Another article of the server";
export const OTHER = `<h2>${OTHER_PHRASE}</h2><p><a id="inside" href="/markup">Back</a></p>`;

export const FOOTER_PHRASE = "A footer of the layout";
export const FOOTER = `<p><b>${FOOTER_PHRASE}</b></p>`;

export const BROKEN_PHRASE = "An article beside a part that threw";
export const BROKEN = `<p>${BROKEN_PHRASE}</p>`;

export const SHELL_PHRASE = "An article in the data of a shell";
export const SHELL = `<p>${SHELL_PHRASE}</p>`;

export const MADE_PHRASE = "Made by a function of the server";
export const MADE = `<p id="made">${MADE_PHRASE}</p>`;
