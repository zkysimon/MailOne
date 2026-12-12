import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from '../src/index.js';

test('email ordering and empty inbox responses', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  const env = { DB: { prepare(sql) {
    const stmt = db.prepare(sql);
    return { bind: (...args) => ({ run: () => stmt.run(...args), first: () => stmt.get(...args) }) };
  } } };
  const to = 'test@example.org';
  const read = async () => (await worker.fetch(new Request('https://example.org/?to=' + to), env)).json();
  let now = 100;
  t.mock.method(Date, 'now', () => now);
  function deliver(id, subject, gate) {
    return worker.email({ to, headers: new Headers({'message-id': id, subject}),
      raw: new ReadableStream({ async start(controller) {
        await gate;
        controller.enqueue(new TextEncoder().encode('body'));
        controller.close();
      } })
    }, env);
  }
  assert.deepEqual(await read(), {});
  const gate = Promise.withResolvers();
  const slow = deliver('z', 'old', gate.promise);
  now++;
  await deliver('a', 'new');
  gate.resolve();
  await slow;
  assert.equal((await read()).subject, 'new');
  await deliver('b', 'winner');
  await deliver('a', 'later');
  await deliver('b', 'another');
  assert.equal((await read()).subject, 'winner');
  now += 86400001;
  assert.deepEqual(await read(), {});
  assert.equal(db.prepare('SELECT count(*) AS n FROM latest_emails').get().n, 0);
});
