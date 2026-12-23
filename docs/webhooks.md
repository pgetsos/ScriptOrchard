# Webhooks

Script Orchard can tell another program when something happens: a chat gets a
line when a chapter is finished, or your phone hears about a failed backup.
The owner adds webhooks under **Settings → Server → Webhooks**. There are none
at first, and up to 10 are possible.

## Messages

A message is a `POST` request with JSON:

```json
{
  "type": "comment.added",
  "timestamp": "2026-12-22T09:30:00.000Z",
  "data": {
    "project": { "id": "main", "title": "The orchard" },
    "revision": 418,
    "by": "anna",
    "comments": [
      { "id": "c1", "scene": { "id": "s7", "title": "Rain" } }
    ]
  }
}
```

| Type               | When                                                      | `data` besides `project` and `revision`             |
| ------------------ | --------------------------------------------------------- | --------------------------------------------------- |
| `scene.saved`      | A minute after the last change, or after 10 minutes of writing | `scenes`: id, title, status and words          |
| `chapter.finished` | The last scene of a chapter becomes Complete              | `chapters`: id, title, number of scenes and words   |
| `comment.added`    | Somebody comments                                         | `by`, and `comments`: id and scene                  |
| `backup.failed`    | Backups begin to fail                                     | Only `place`: `server` or `offsite`                 |
| `test`             | The owner chooses Test                                    | Nothing                                             |

Messages have titles, account names and numbers, but never the text of a scene
or a comment. Somebody with a reader link appears in `by` with the name of the
link and “(guest)”. Replies send nothing. A list names 200 things at most.
Restoring or importing a version sends nothing. A scene that is saved while a
message is on its way is in the next message. Ignore types and fields you
don’t know, because new ones can appear.

Answer with a status from 200 to 299 within 15 seconds and do longer work
afterwards. The rest of the answer is ignored. Otherwise the server tries again
after 1, 5 and 30 minutes, 2 hours and 12 hours, and then gives up. If an
address fails again and again, the server waits longer, up to an hour between
attempts. The same message can arrive twice. Its `webhook-id` tells you.

## Checking the signature

Messages follow [Standard Webhooks](https://www.standardwebhooks.com), which has
libraries for many languages. Three headers come along:

- `webhook-id`: names the message, the same for every attempt
- `webhook-timestamp`: seconds since 1970, when this attempt was made
- `webhook-signature`: `v1,` and an HMAC-SHA256 in Base64

The key is the signing secret without `whsec_`, decoded from Base64. The signed
text is the id, the timestamp and the body as it arrived, joined with dots:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

function genuine(headers, body, secret) {
  const id = headers["webhook-id"],
    time = headers["webhook-timestamp"];
  if (Math.abs(Date.now() / 1000 - time) > 300) return false;
  const expected = createHmac("sha256", Buffer.from(secret.slice(6), "base64"))
    .update(`${id}.${time}.${body}`)
    .digest();
  const sent = Buffer.from(headers["webhook-signature"].slice(3), "base64");
  return sent.length === expected.length && timingSafeEqual(sent, expected);
}
```

## Which addresses work

- `https` anywhere on the internet. Redirects are not followed.
- Private addresses, also with `http`, after the owner turns on **The program is
  on my own network** for this webhook. In a container, `localhost` is the
  container itself.
- Never link-local and other special addresses, where cloud providers keep
  credentials.

The address and the secret are stored sealed. The page shows only the beginning
of the address, because the rest often is a key.
