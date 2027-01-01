import { openAsBlob } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const OFFICIAL_ORIGIN = 'https://genzcloud.site';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KINDS = new Set(['html', 'static', 'react-vite', 'auto']);
const TERMINAL = new Set(['live', 'failed', 'canceled', 'rolled_back', 'stopped']);
const CLI_TOKEN = /^gzc_cli_[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

export class GenzcloudError extends Error {
  constructor(message, { code = 'SDK_ERROR', status = null } = {}) {
    super(message);
    this.name = 'GenzcloudError';
    this.code = code;
    this.status = status;
  }
}
function fail(message, code = 'INVALID_ARGUMENT', status = null) {
  throw new GenzcloudError(message, { code, status });
}
function originOf(value) {
  let url;
  try { url = new URL(value); } catch { fail('API URL must be a valid HTTPS origin.'); }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    fail('API URL must be an origin only, without credentials, paths, query or fragment.');
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) {
    fail('HTTPS is required except for local loopback development.');
  }
  return url.origin;
}
function validateToken(value, origin) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || value.length < 1 || value.length > 4096 || !/^[\x21-\x7e]+$/.test(value)) {
    fail('Invalid API session token.');
  }
  if (origin === OFFICIAL_ORIGIN && !CLI_TOKEN.test(value)) {
    fail('Hosted authentication requires an authorized scoped GENZCLOUD CLI token.');
  }
  return value;
}
function id(value, label) {
  if (typeof value !== 'string' || !UUID.test(value)) fail(label + ' must be a UUID.');
  return value;
}
function positiveInteger(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    fail(label + ' must be an integer from ' + min + ' to ' + max + '.');
  }
  return value;
}
function object(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail('Unexpected API response.', 'INVALID_RESPONSE');
  }
  return value;
}
function deploymentOf(result) {
  const deployment = object(object(result).deployment);
  if (typeof deployment.id !== 'string' || !UUID.test(deployment.id) || typeof deployment.status !== 'string') {
    fail('Unexpected deployment response.', 'INVALID_RESPONSE');
  }
  return deployment;
}
function repoArgs(options) {
  const { repo, branch } = object(options);
  if (typeof repo !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(repo) ||
      typeof branch !== 'string' || !/^[A-Za-z0-9._/-]{1,100}$/.test(branch)) {
    fail('Use a repository in owner/name form and a valid branch.');
  }
  return { repo, branch };
}

/** Dependency-free Node client. Tokens are passed explicitly, never persisted. */
export class GenzcloudClient {
  #origin;
  #token;
  constructor({ apiUrl = OFFICIAL_ORIGIN, token } = {}) {
    this.#origin = originOf(apiUrl);
    this.#token = validateToken(token, this.#origin);
  }
  get apiUrl() { return this.#origin; }

  async #request(path, { method = 'GET', auth = true, json, body, timeout = 30000 } = {}) {
    const headers = { accept: 'application/json', 'user-agent': 'genzcloud-sdk-js/0.1.0' };
    if (method !== 'GET' && method !== 'HEAD' && this.#origin.startsWith('https://')) {
      headers.origin = this.#origin;
    }
    if (auth) {
      if (!this.#token) fail('An authorized session token is required.', 'UNAUTHENTICATED');
      headers.authorization = 'Bearer ' + this.#token;
    }
    if (json !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(json);
    }
    let response;
    try {
      response = await fetch(this.#origin + '/api' + path, {
        method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(timeout)
      });
    } catch {
      fail('Could not reach GENZCLOUD. Check connection and system status.', 'NETWORK_ERROR');
    }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => {});
      fail('Unexpected API redirect; credentials were not forwarded.', 'REDIRECT', response.status);
    }
    if (!response.headers.get('content-type')?.toLowerCase().includes('application/json')) {
      await response.body?.cancel().catch(() => {});
      fail('API returned a non-JSON response. Browser verification may be required.', 'NON_JSON', response.status);
    }
    let result;
    try { result = await response.json(); } catch {
      fail('Invalid API response.', 'INVALID_RESPONSE', response.status);
    }
    if (!response.ok) {
      const rawCode = result?.error?.code;
      const code = typeof rawCode === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(rawCode) &&
        !rawCode.includes(this.#token ?? '\0') ? rawCode : 'HTTP_' + response.status;
      // Do not include raw response bodies, messages, headers, URLs or secrets in errors.
      const message = response.status === 401 ? 'Authentication failed; sign in again.' :
        response.status === 403 ? 'Permission denied. Developer approval or browser verification may be required.' :
        response.status === 429 ? 'Rate limit reached; wait before trying again.' :
        response.status === 413 ? 'Upload exceeds the server limit.' : 'API request failed.';
      fail(message, code, response.status);
    }
    return object(result);
  }

  async #list(path) {
    const rows = [];
    for (let page = 1; page <= 100; page++) {
      const response = await this.#request(path + '?page=' + page + '&pageSize=100');
      if (!Array.isArray(response.data) || !Number.isSafeInteger(response.total) || response.total < 0) {
        fail('Invalid paginated response.', 'INVALID_RESPONSE');
      }
      rows.push(...response.data.map(object));
      if (rows.length >= response.total || response.data.length < 100) return rows;
    }
    fail('Too many results; use the dashboard.', 'PAGINATION_LIMIT');
  }

  health() { return this.#request('/health', { auth: false }); }
  async getCurrentUser() { return object((await this.#request('/auth/me')).user); }
  getProjectDefaults() { return this.#request('/projects/defaults'); }
  listProjects() { return this.#list('/projects'); }
  async createProject({ name, kind = 'auto' } = {}) {
    if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 48) {
      fail('Project name must be 2–48 characters.');
    }
    if (!KINDS.has(kind)) fail('Beta supports html, static, react-vite and auto.');
    return object(await this.#request('/projects', {
      method: 'POST', json: { name: name.trim(), kind, sourceKind: 'zip' }
    }));
  }
  async listDeployments(projectId) {
    return this.#list('/projects/' + id(projectId, 'Project ID') + '/deployments');
  }
  async #deploymentDetail(projectId, deploymentId, timeout) {
    return this.#request('/projects/' + id(projectId, 'Project ID') + '/deployments/' +
      id(deploymentId, 'Deployment ID'), { timeout });
  }
  async getDeployment(projectId, deploymentId) {
    return deploymentOf(await this.#deploymentDetail(projectId, deploymentId));
  }
  async getDeploymentLogs(projectId, deploymentId) {
    const response = await this.#deploymentDetail(projectId, deploymentId);
    const logs = response.logs ?? [];
    if (!Array.isArray(logs)) fail('Unexpected deployment logs.', 'INVALID_RESPONSE');
    return logs.map(object);
  }
  async deployZip(projectId, zipPath) {
    id(projectId, 'Project ID');
    if (typeof zipPath !== 'string' || !/\.zip$/i.test(zipPath)) fail('Provide a .zip archive path.');
    const info = await stat(zipPath).catch(() => null);
    if (!info?.isFile() || info.size === 0) fail('ZIP must be a nonempty file.');
    const defaults = await this.getProjectDefaults();
    if (typeof defaults.maxZipMb !== 'number' || !Number.isFinite(defaults.maxZipMb) || defaults.maxZipMb <= 0) {
      fail('Cannot determine server upload limit.', 'INVALID_RESPONSE');
    }
    const limit = defaults.maxZipMb * 1024 * 1024;
    if (info.size > limit) fail('ZIP exceeds current server limit of ' + defaults.maxZipMb + ' MB.', 'UPLOAD_TOO_LARGE');
    let file;
    try { file = await openAsBlob(zipPath, { type: 'application/zip' }); }
    catch { fail('Unable to open the ZIP archive.'); }
    if (!file.size || file.size > limit) fail('ZIP size changed or exceeds current server limit.', 'UPLOAD_TOO_LARGE');
    const form = new FormData();
    form.append('file', file, basename(zipPath));
    return deploymentOf(await this.#request('/projects/' + projectId + '/deployments/upload', {
      method: 'POST', body: form, timeout: 180000
    }));
  }
  async deployGitHub(projectId, options) {
    return deploymentOf(await this.#request('/projects/' + id(projectId, 'Project ID') + '/deployments/github', {
      method: 'POST', json: repoArgs(options), timeout: 120000
    }));
  }
  /** Poll until a terminal state, then return it. No automatic retries on failures/rate limits. */
  async waitForDeployment(projectId, deploymentId, { timeoutMs = 900000, intervalMs = 4000 } = {}) {
    id(projectId, 'Project ID');
    id(deploymentId, 'Deployment ID');
    positiveInteger(timeoutMs, 1, 900000, 'timeoutMs');
    positiveInteger(intervalMs, 1000, 60000, 'intervalMs');
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const deployment = deploymentOf(await this.#deploymentDetail(projectId, deploymentId,
        Math.max(1, Math.min(30000, deadline - Date.now()))));
      if (TERMINAL.has(deployment.status)) return deployment;
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      await delay(Math.min(remaining, intervalMs));
    }
    fail('Deployment wait timed out. Check status; this does not cancel the deployment.', 'WAIT_TIMEOUT');
  }
}
