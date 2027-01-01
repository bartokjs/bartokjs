# Refetching a page's data

A page has the data that its load functions returned when it was shown. The renderer's `useRefetch()` requests the data again, without a navigation:

```tsx
import { useRefetch } from "@bartokjs/react";

export default function Inbox(props: Levels["inbox.page"]["props"]) {
  const { refetch, refetching, error } = useRefetch({
    interval: 30_000,
    onFocus: true,
    stay: true,
  });

  return (
    <main>
      <Messages messages={props.messages} />
      <button onClick={() => void refetch()} disabled={refetching}>
        Refresh
      </button>
      {error?.status === 401 && <LoginDialog onDone={() => void refetch()} />}
    </main>
  );
}
```

- **A refetch requests the whole page**: every level's data, in one request to the page's data URL, which is the request that a navigation to the page sends. Every level's hooks and load functions run for it, so a page that refetches every few seconds pays for its layouts' load functions too. There are no keys, and nothing is cached. A refetch isn't meant for a part of a page that should be fetched separately.
- **`refetch()`** sends the request now. Call it after something that has changed the page's data, like an API call. It resolves to the `error` that's described below, or to nothing (when data arrived, and when something else is shown in the page's place). With React, it can be awaited in a transition or in a form's `action`. See [Optimistic updates](mutations.md#optimistic-updates) for an example with `useOptimistic`.
- **Automatic refetching** happens when the options enable it: `interval` (milliseconds after the data arrived; it pauses while the document is hidden, and refetches at once when the document becomes visible after that long), `onFocus` (when the visitor comes back to the tab or the window), and `onReconnect` (when the network is back). The last two only refetch data that's older than `minAge` (one second by default). Without options, nothing is refetched automatically.
- **The state belongs to the page, and not to the component**: Every component that calls the hook has the same state, only one request is in flight at a time, and the shortest interval wins.
- **A `refetch()` call while a request is in flight waits for a second request**, which is sent when the first one has ended. The server may have answered the first request before the change that the call follows, such as a mutation. So the call never resolves with data from before it. All calls in the meantime share the second request. An automatic refetch that's due while a request is in flight sends no request of its own.
- **When something other than data comes back**, the browser shows what a navigation to the page would show: A redirect is followed, and a level that refused or failed shows its boundary. A guard that redirects a visitor without a session to the sign-in page does so here as well.
- **`stay: true`** keeps the page instead: Only data replaces data. Anything else leaves the page as it is, with what the visitor typed into it, and `error` describes what came back: `status` (of a level that refused or failed, of a redirect, or of a response that isn't page data), `data` (what a level refused with), and `redirect` (where the server redirected to, which the browser didn't follow). The component handles the error, for example by showing a dialog over the page for signing in again, as above. `stay` belongs to the page too: It applies to every refetch, whichever component starts it, while a component that sets it is mounted.
- **A response that doesn't come from the pages**, or no response at all (the network is down), leaves the page as it is either way, with the status in `error` (0 when there was no response). A refetch never causes a full page load. `error` is cleared once data arrives or another page is shown.
- **A form's result** stays available after a refetch.
- A page with no server code has nothing to refetch.
