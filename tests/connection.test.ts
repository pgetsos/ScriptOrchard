import assert from "node:assert/strict";
import { test } from "node:test";
import { connection, recognise } from "../shared/connection.ts";
import { fill } from "../shared/message.ts";

test("a stored sentence about a connection finds its pattern again", () => {
  const all = { host: "a-b.example", code: "EPROTO", status: "502" };
  for (const text of Object.values(connection)) {
    const values = text.includes("{reason}")
      ? { reason: fill(connection.refused, { host: "10.0.0.1" }) }
      : Object.fromEntries(
          Object.entries(all).filter(([key]) => text.includes(`{${key}}`)),
        );
    assert.deepEqual(recognise(fill(text, values)), { text, values });
  }
  assert.equal(recognise("The storage is full."), undefined);
  assert.equal(recognise(""), undefined);
});
