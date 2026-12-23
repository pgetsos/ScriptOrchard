#!/bin/sh
set -eu
WRITER_PASSWORD=$(node -p 'crypto.randomUUID()')
export WRITER_PASSWORD
node server/main.ts &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {setTimeout as wait} from 'node:timers/promises'
import {compact} from './server/housekeeping.ts'
const url = 'http://127.0.0.1:3000'
for (let i=0; i<60; i++) {
  if ((await fetch(url+'/health').catch(()=>null))?.ok) break
  await wait(250)
}
assert.equal((await fetch(url+'/health')).status, 200)
assert.match(await (await fetch(url)).text(), /Script Orchard/)
assert.equal((await fetch(url+'/api/backup')).status, 401)
assert.equal((await fetch(url+'/api/source')).status, 401)
const login = await fetch(url+'/api/login',{
  method:'POST',
  headers:{'Content-Type':'application/json','X-Writer':'1'},
  body:JSON.stringify({password:process.env.WRITER_PASSWORD})
})
assert.equal(login.status,200)
const headers={cookie:login.headers.get('set-cookie').split(';')[0]}
const state=await (await fetch(url+'/api/project',{headers})).json()
assert.equal(state.project.entries.length,0)
assert.equal(state.project.title,'Untitled project')
for(const route of ['/sw.js','/license.txt','/godot-license.txt','/api/source','/api/pdf','/api/epub','/api/activity']){
 const r=await fetch(url+route,{headers})
 assert.equal(r.status,200,route)
 assert.ok((await r.arrayBuffer()).byteLength)
}
// Shrinking a database takes a temporary file, and the system is read-only.
const db = new DatabaseSync(process.env.DATA_DIR+'/smoke.sqlite')
db.exec(`CREATE TABLE rooms(x); CREATE TABLE t(id INTEGER PRIMARY KEY,b BLOB);
  INSERT INTO t(b) SELECT randomblob(100000) FROM (WITH n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<200) SELECT i FROM n);
  DELETE FROM t WHERE id%2`)
assert.equal(compact(db),true)
db.close()
console.log('Verified HTTP, login, empty database, private API access control and temporary files.')
JS
