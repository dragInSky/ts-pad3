import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import pg from 'pg';

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL || 'postgres://dz8:dz8@localhost:5432/dz8' });
const url = process.env.API_URL || 'http://localhost:3000';
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
after(() => db.end());

test('Профиль, обновление токенов и выход', async () => {
  const email = 'test-' + randomBytes(6).toString('hex') + '@example.test';
  const phone = '79' + randomInt(100000000, 999999999);
  const password = 'student123';

  async function call(path: string, method: string, data?: object, access = '', cookie = '') {
    const response = await fetch(url + '/api/' + path, {
      method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + access, Cookie: cookie },
      body: data ? JSON.stringify(data) : undefined
    });
    const setCookie = response.headers.get('set-cookie') || '';
    return { status: response.status, body: await response.json(), cookie: setCookie.split(';')[0], setCookie };
  }

  let id = '';
  try {
    assert.equal((await call('me', 'GET')).status, 401);
    const registered = await call('register', 'POST', { name: 'Студент', email, phone, password });
    assert.equal(registered.status, 201);
    id = registered.body.user.id;
    const access = registered.body.accessToken;
    const cookie = registered.cookie;
    assert.match(registered.setCookie, /HttpOnly/);
    assert.match(registered.setCookie, /SameSite=Strict/);
    assert.equal(registered.body.user.password_hash, undefined);
    assert.equal((await call('register', 'POST', { name: 'Дубликат', email, phone, password })).status, 409);
    assert.equal((await call('me', 'GET', undefined, '', cookie)).status, 401);
    assert.equal((await call('refresh', 'POST', {}, access)).status, 401);
    assert.equal((await call('profile', 'PATCH', { name: 'Иван', email, phone }, access)).status, 403);
    assert.equal((await call('confirm', 'POST', { channel: 'email', code: '000000' }, access)).status, 400);
    assert.equal((await call('confirm', 'POST', { channel: 'email', code: '123456' }, access)).body.emailVerified, true);
    assert.equal((await call('profile', 'PATCH', { name: 'Иван', email, phone }, access)).body.name, 'Иван');

    const { rows: [stored] } = await db.query('select access_hash, refresh_hash from token_sessions where user_id = $1', [id]);
    assert.equal(stored.access_hash, hash(access));
    assert.equal(stored.refresh_hash, hash(cookie.split('=')[1]));
    await db.query("update token_sessions set access_until = now() - interval '1 second' where access_hash = $1", [hash(access)]);
    assert.equal((await call('me', 'GET', undefined, access)).status, 401);
    const attempts = await Promise.all([
      call('refresh', 'POST', {}, '', cookie),
      call('refresh', 'POST', {}, '', cookie)
    ]);
    assert.deepEqual(attempts.map(result => result.status).sort(), [200, 401]);
    const renewed = attempts.find(result => result.status === 200)!;
    assert.notEqual(renewed.body.accessToken, access);
    assert.notEqual(renewed.cookie, cookie);
    assert.equal((await call('refresh', 'POST', {}, '', cookie)).status, 401);
    assert.equal((await call('me', 'GET', undefined, renewed.body.accessToken)).body.name, 'Иван');

    const second = await call('login', 'POST', { login: phone, password });
    assert.equal(second.status, 200);
    const changed = await call('password', 'PATCH', { current: password, password: 'newpass123' }, renewed.body.accessToken, renewed.cookie);
    assert.equal(changed.status, 200);
    assert.equal((await call('me', 'GET', undefined, second.body.accessToken)).status, 401);
    assert.equal((await call('refresh', 'POST', {}, '', second.cookie)).status, 401);
    assert.equal((await call('login', 'POST', { login: email, password })).status, 401);
    const fresh = await call('login', 'POST', { login: email, password: 'newpass123' });
    assert.equal(fresh.status, 200);
    const { rows: [user] } = await db.query('select password_hash from users where id = $1', [id]);
    assert.match(user.password_hash, /^[a-f0-9]{32}:[a-f0-9]{128}$/);
    await db.query("update token_sessions set refresh_until = now() - interval '1 second' where access_hash = $1", [hash(changed.body.accessToken)]);
    assert.equal((await call('refresh', 'POST', {}, '', changed.cookie)).status, 401);
    assert.equal((await call('logout', 'POST', {}, '', fresh.cookie)).status, 200);
    assert.equal((await call('me', 'GET', undefined, fresh.body.accessToken)).status, 401);
    assert.equal((await call('refresh', 'POST', {}, '', fresh.cookie)).status, 401);
  } finally {
    if (id) await db.query('delete from users where id = $1', [id]);
  }
});
