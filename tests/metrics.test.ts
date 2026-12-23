import test from "node:test";
import assert from "node:assert/strict";
import { metricsToken } from "../server/metrics.ts";
import { serve, testFolder, writerPassword } from "./serve.ts";

const key = "a-throwaway-monitor-token";

test("a monitor reads numbers without names or titles", async (t) => {
  const { dir, remove } = testFolder();
  const s = await serve(dir, { metricsToken: key, bridgeToken: undefined });
  t.after(async () => {
    await s.close();
    remove();
  });
  const owner = await s.login();
  await s.add(owner, "anna-example");
  await s.login("anna-example", writerPassword);
  const head = s.store.head("main")!;
  s.store.save(head.rev, { ...head.project, title: "Secret title" }, "Draft");
  s.store.create("Another secret title");
  await s.call("workspace", owner);
  await s.call("nothing-here/Secret-path", owner);

  const ask = (value?: string, method = "GET") =>
    fetch(s.base + "/api/metrics", {
      method,
      headers: value ? { Authorization: value } : {},
    });
  // A session or a password is not enough, and neither is a part of the key.
  for (const wrong of [
    undefined,
    "Bearer ",
    "Bearer x",
    "Bearer " + key + "x",
    key,
  ]) {
    const r = await ask(wrong);
    assert.equal(r.status, 401, wrong);
    assert.equal((await r.text()).includes("orchard_"), false);
  }
  assert.equal((await s.call("metrics", owner)).status, 401);

  const r = await ask("Bearer " + key);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type")!, /^text\/plain; version=0\.0\.4/);
  assert.equal(r.headers.get("cache-control"), "no-store");
  const text = await r.text();
  for (const secret of [/anna/, /secret/i, /main/, /token/i, /127\.0/])
    assert.doesNotMatch(text, secret);

  // Every line is one the format knows, and every value belongs to a type.
  const types = new Map<string, string>(),
    values = new Map<string, number>();
  assert.ok(text.endsWith("\n"));
  for (const line of text.trimEnd().split("\n")) {
    const type = /^# TYPE (\w+) (gauge|counter|histogram)$/.exec(line);
    if (type) {
      assert.equal(types.has(type[1]), false, line);
      types.set(type[1], type[2]);
      continue;
    }
    if (/^# HELP \w+ .+$/.test(line)) continue;
    const value =
      /^(\w+)(\{\w+="[\w.+-]*"(?:,\w+="[\w.+-]*")*\})? (-?[\d.e+-]+)$/.exec(
        line,
      );
    assert.ok(value, line);
    assert.ok(
      types.has(value[1]) ||
        types.get(value[1].replace(/_(bucket|sum|count)$/, "")) === "histogram",
      line,
    );
    values.set(value[1] + (value[2] ?? ""), Number(value[3]));
  }
  assert.equal(values.get("orchard_projects"), 2);
  assert.equal(values.get("orchard_accounts"), 2);
  assert.equal(values.get("orchard_sessions"), 2);
  assert.equal(values.get("orchard_backup_failed"), 0);
  assert.equal(values.has("orchard_offsite_failed"), false);
  assert.ok(values.get("orchard_database_bytes")! > 4096);
  assert.ok(
    values.get(
      'orchard_requests_total{method="GET",kind="app",status="4xx"}',
    )! >= 6,
  );
  const count = values.get("orchard_request_seconds_count")!;
  assert.equal(values.get('orchard_request_seconds_bucket{le="+Inf"}'), count);
  assert.ok(count >= 10);

  s.services.backupDone(false);
  assert.match(
    await (await ask("Bearer " + key)).text(),
    /^orchard_backup_failed 1$/m,
  );
  s.services.webhooks.create({
    label: "Secret label",
    url: "http://127.0.0.1:1/",
    events: ["backup.failed"],
    allowPrivate: true,
  });
  s.services.webhooks.emit("backup.failed", {});
  await s.services.background.run("webhooks");
  const later = await (await ask("Bearer " + key)).text();
  assert.match(later, /^orchard_webhook_messages_waiting 1$/m);
  assert.match(later, /^orchard_webhooks_failing 1$/m);
  assert.doesNotMatch(later, /label|127\.0/);
});

test("metrics are off without a key, and a bridge key doesn't open them", async (t) => {
  const { dir, remove } = testFolder();
  t.after(remove);
  const off = await serve(dir);
  const owner = await off.login();
  assert.equal((await off.call("metrics")).status, 401);
  assert.equal((await off.call("metrics", owner)).status, 404);
  await off.close();

  const bridge = "a-throwaway-bridge-token";
  const both = await serve(dir, { metricsToken: key, bridgeToken: bridge });
  const ask = async (token: string) =>
    (
      await fetch(both.base + "/api/metrics", {
        headers: { Authorization: "Bearer " + token },
      })
    ).status;
  assert.equal(await ask(key), 200);
  assert.equal(await ask(bridge), 401);
  await both.close();
});

test("METRICS_TOKEN must be hard to guess", () => {
  assert.equal(metricsToken(""), undefined);
  assert.equal(metricsToken("  "), undefined);
  assert.equal(metricsToken(` ${key}\n`), key);
  for (const wrong of ["short", "x".repeat(257), "with a space in the middle"])
    assert.throws(() => metricsToken(wrong), /METRICS_TOKEN/);
});
