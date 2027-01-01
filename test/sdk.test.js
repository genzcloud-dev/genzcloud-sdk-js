import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GenzcloudClient, GenzcloudError } from '../index.js';

const projectId = '11111111-1111-4111-8111-111111111111';
const deploymentId = '22222222-2222-4222-8222-222222222222';
const token = 'mock-token';
const fixture = { id: deploymentId, projectId, status: 'live', url: 'https://example.invalid/' };
let server, origin, dir, cloud;
const seen = [];
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'genzcloud-sdk-test-'));
  await writeFile(join(dir, 'site.zip'), Buffer.from([80, 75, 3, 4]));
  await writeFile(join(dir, 'large.zip'), Buffer.alloc(1024 * 1024 + 1));
  server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    seen.push({ path: req.url, method: req.method, auth: req.headers.authorization, body });
    function reply(status, value) {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(value));
    }
    if (req.url === '/api/health') return reply(200, { ok: true });
    if (req.headers.authorization === 'Bearer redirect-token') {
      res.writeHead(302, { location: origin + '/should-not-fetch' });
      return res.end();
    }
    if (req.headers.authorization === 'Bearer html-token') {
      res.writeHead(403, { 'content-type': 'text/html' });
      return res.end('<html>Verify</html>');
    }
    if (req.headers.authorization !== 'Bearer ' + token) {
      return reply(401, { error: { code: 'UNAUTHENTICATED', message: 'Bearer ' + req.headers.authorization } });
    }
    if (req.url === '/api/auth/me') return reply(200, { user: { id: projectId, email: 'test@example.invalid' } });
    if (req.url === '/api/projects/defaults') return reply(200, { maxZipMb: 1 });
    if (req.url === '/api/projects' && req.method === 'POST') return reply(201, { id: projectId, ...JSON.parse(body) });
    if (req.url === '/api/projects?page=1&pageSize=100') {
      return reply(200, { data: Array.from({ length: 100 }, () => ({ id: projectId, name: 'Example' })), total: 101 });
    }
    if (req.url === '/api/projects?page=2&pageSize=100') return reply(200, { data: [{ id: projectId, name: 'Last' }], total: 101 });
    if (req.url === '/api/projects/' + projectId + '/deployments?page=1&pageSize=100') return reply(200, { data: [fixture], total: 1 });
    if (req.url === '/api/projects/' + projectId + '/deployments/' + deploymentId) {
      return reply(200, { deployment: fixture, logs: [{ ts: 'now', step: 'build', line: 'Built' }] });
    }
    if (req.url === '/api/projects/' + projectId + '/deployments/upload' ||
        req.url === '/api/projects/' + projectId + '/deployments/github') {
      return reply(202, { deployment: fixture });
    }
    return reply(404, { error: { code: 'NOT_FOUND' } });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = 'http://127.0.0.1:' + server.address().port;
  cloud = new GenzcloudClient({ apiUrl: origin, token });
});
after(async () => {
  await new Promise(resolve => server.close(resolve));
  // Only remove the unique directory created by this test.
  await rm(dir, { recursive: true, force: true });
});

test('public health does not send credentials', async () => {
  assert.equal((await cloud.health()).ok, true);
  assert.equal(seen.at(-1).auth, undefined);
});
test('authentication and private state', async () => {
  assert.equal((await cloud.getCurrentUser()).email, 'test@example.invalid');
  assert.equal(seen.at(-1).auth, 'Bearer ' + token);
  assert.deepEqual(Object.keys(cloud), []);
  await assert.rejects(new GenzcloudClient({ apiUrl: origin }).listProjects(), { code: 'UNAUTHENTICATED' });
});
test('project lists paginate and preserve server order', async () => {
  const rows = await cloud.listProjects();
  assert.equal(rows.length, 101);
  assert.equal(rows.at(-1).name, 'Last');
});
test('create project shape and defaults', async () => {
  assert.equal((await cloud.getProjectDefaults()).maxZipMb, 1);
  const project = await cloud.createProject({ name: 'Example', kind: 'react-vite' });
  assert.equal(project.id, projectId);
  assert.deepEqual(JSON.parse(seen.at(-1).body), { name: 'Example', kind: 'react-vite', sourceKind: 'zip' });
});
test('list deployments, status, logs and wait', async () => {
  assert.equal((await cloud.listDeployments(projectId))[0].id, deploymentId);
  assert.equal((await cloud.getDeployment(projectId, deploymentId)).status, 'live');
  assert.equal((await cloud.getDeploymentLogs(projectId, deploymentId))[0].line, 'Built');
  assert.equal((await cloud.waitForDeployment(projectId, deploymentId)).status, 'live');
});
test('ZIP multipart and live limit', async () => {
  assert.equal((await cloud.deployZip(projectId, join(dir, 'site.zip'))).id, deploymentId);
  const request = seen.at(-1);
  assert.match(request.body.toString(), /name="file"; filename="site.zip"/);
  const uploads = seen.filter(x => x.path.endsWith('/upload')).length;
  await assert.rejects(cloud.deployZip(projectId, join(dir, 'large.zip')), { code: 'UPLOAD_TOO_LARGE' });
  assert.equal(seen.filter(x => x.path.endsWith('/upload')).length, uploads);
});
test('GitHub deployment only on existing project', async () => {
  assert.equal((await cloud.deployGitHub(projectId, { repo: 'owner/repo', branch: 'main' })).id, deploymentId);
  assert.deepEqual(JSON.parse(seen.at(-1).body), { repo: 'owner/repo', branch: 'main' });
});
test('invalid origins, credentials, UUIDs and options rejected', async () => {
  for (const apiUrl of ['http://evil.example', 'https://user:secret@example.com', 'https://example.com/api', 'https://example.com?x=1']) {
    assert.throws(() => new GenzcloudClient({ apiUrl }), GenzcloudError);
  }
  assert.throws(() => new GenzcloudClient({ token: 'ordinary-browser-token' }), GenzcloudError);
  assert.throws(() => new GenzcloudClient({ apiUrl: origin, token: 'bad\r\nheader' }), GenzcloudError);
  await assert.rejects(cloud.getDeployment('../admin', deploymentId), GenzcloudError);
  await assert.rejects(cloud.createProject({ name: 'Example', kind: 'docker' }), GenzcloudError);
  await assert.rejects(cloud.deployGitHub(projectId, { repo: 'owner/repo', branch: 'bad branch' }), GenzcloudError);
});
test('redirects blocked and errors do not expose bearer', async () => {
  await assert.rejects(new GenzcloudClient({ apiUrl: origin, token: 'redirect-token' }).getCurrentUser(), { code: 'REDIRECT' });
  assert.equal(seen.some(x => x.path === '/should-not-fetch'), false);
  await assert.rejects(new GenzcloudClient({ apiUrl: origin, token: 'html-token' }).getCurrentUser(), { code: 'NON_JSON' });
  await assert.rejects(new GenzcloudClient({ apiUrl: origin, token: 'private-secret' }).getCurrentUser(), err => {
    assert.equal(err.status, 401);
    assert.doesNotMatch(String(err), /private-secret/);
    return err.code === 'UNAUTHENTICATED';
  });
});
test('hosted HTTPS mutation uses same Origin and never follows redirects', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://genzcloud.site/api/projects');
    assert.equal(options.headers.origin, 'https://genzcloud.site');
    assert.equal(options.headers.authorization, 'Bearer gzc_cli_x.y.z');
    assert.equal(options.redirect, 'manual');
    return new Response(JSON.stringify({ id: projectId, name: 'Mock' }), { status: 201, headers: { 'content-type': 'application/json' } });
  });
  const hosted = new GenzcloudClient({ token: 'gzc_cli_x.y.z' });
  assert.equal((await hosted.createProject({ name: 'Mock' })).id, projectId);
  assert.equal(mock.mock.callCount(), 1);
});
