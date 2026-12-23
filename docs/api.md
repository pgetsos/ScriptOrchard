# The API

Programs can read and write one project of your Script Orchard server: count
words for a widget, copy scenes to another tool and back, or make an EPUB every
night. The API is off until the owner turns on access tokens under
**Settings → Server → Ways into the workspace**.

[openapi.json](openapi.json) lists every address with its parameters and
answers for tools that read OpenAPI 3.1. A test compares it with the server.

## Access tokens

The owner, co-owners and editors create tokens under **Settings → Account →
Access tokens**.
A token has

- one project,
- one or more permissions: `read`, `write` or `export`,
- an end, a year away at most.

It is shown once. The server keeps only a fingerprint. Send it with every
request:

```sh
curl -H "Authorization: Bearer $TOKEN" https://writing.example/api/v1/projects
```

A token never does more than the person who made it. It ends when that person
is removed, may no longer write in the project or gets a new password from the
owner, and when the project is deleted. It can’t sign in, make other tokens or
see accounts, settings, backups or other projects. Each person can have 20.

Treat a token like a password. Keep it out of addresses, scripts you share and
public repositories. If one leaks, remove it in the same place. That works at
once.

## Addresses

All begin with `/api/v1`.

| Request                                   | Permission | What it does                                              |
| ----------------------------------------- | ---------- | --------------------------------------------------------- |
| `GET /projects`                           | read       | The project of the token                                  |
| `GET /projects/{project}`                 | read       | Title, words and newest revision                          |
| `GET /projects/{project}/outline`         | read       | Acts, chapters and scenes with their ids                  |
| `GET /projects/{project}/words`           | read       | Words in total and per day                                |
| `GET /projects/{project}/scenes/{scene}`  | read       | A scene as `html`, `markdown` or `text`                   |
| `PUT /projects/{project}/scenes/{scene}`  | write      | Replaces the text of a scene                              |
| `GET /projects/{project}/codex`           | read       | Codex entries without their text                          |
| `GET /projects/{project}/codex/{entry}`   | read       | One entry                                                 |
| `GET /projects/{project}/exports/{format}` | export    | A file: `epub`, `pdf`, `screenplay`, `word` or `markdown` |

Exports take the choices of the Export dialog as a query, for example
`/exports/pdf?page=a5&contents=0`.

## Changing a scene

Read the scene, change the text, and send it back with the `revision` you got:

```sh
curl -H "Authorization: Bearer $TOKEN" \
  "$SERVER/api/v1/projects/$PROJECT/scenes/$SCENE?format=markdown"

curl -X PUT -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"revision": 41, "format": "markdown", "text": "It _rained_ again."}' \
  "$SERVER/api/v1/projects/$PROJECT/scenes/$SCENE"
```

If somebody changed this scene after revision 41, the answer is `409` and
nothing is saved. Read the scene again and repeat your change on the new text.
Changes to other scenes don’t matter. A scene with an open shared draft can’t
be replaced either.

`html` returns exactly what the editor stores, so use it to keep all
formatting. `markdown` keeps headings, lists, tables, emphasis, links and
pictures. `text` has only words, and each line becomes a paragraph. Both lose
alignment, underlining, links to the Codex and the size of pictures. Footnotes
and captions become ordinary text of the scene when you send them back. The server removes HTML that the editor doesn’t
know. While changes are tracked in a scene, what a program sends is a suggestion
like any other edit.

Long Markdown is converted one text at a time. After a 503, wait as long as
`Retry-After` says and try again. After a 422 the text is too long: send HTML,
or split the scene.

Earlier text stays in the project’s history like any other save, under your name
and the name of the token. Automatic versions are thinned out with age, so create a
snapshot before a large change.

## Errors and limits

Errors are JSON with a sentence for people: `{"error": "…"}`.

| Status | Meaning                                                                 |
| ------ | ----------------------------------------------------------------------- |
| 400    | Something in the request is missing or has another form                 |
| 401    | No token, or it ended or was removed                                    |
| 403    | The token lacks the permission, or tokens are turned off                |
| 404    | No such scene, entry or address in this project                         |
| 409    | The scene changed since the revision you sent, or a shared draft is open |
| 413    | The text is larger than the server accepts                              |
| 422    | The file can’t be made from this manuscript, or Markdown text is too long |
| 429    | More than 600 reads, 120 writes or 30 exports in a minute               |
| 503    | Too much to convert at once. Wait as long as `Retry-After` says          |

## What stays the same

Addresses and fields of version 1 keep their meaning. New fields can appear, so
ignore those you don’t know. A change that would break programs gets a new
number in the address.

The API answers programs, not web pages of other sites: it sends no CORS
headers. It doesn’t work on a server that is reserved for Desktop Bridges with
`WRITER_BRIDGE_TOKEN`, because both use the same header, nor in the Desktop app.
