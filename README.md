# GENZCLOUD JavaScript SDK

**Build. Deploy. Ship.** | Developer Beta | v0.1.0

A lightweight, dependency-free ESM client for the official GENZCLOUD API, written for Node.js with TypeScript declarations. Built in Cambodia.

[Website](https://genzcloud.site/) · [Documentation](https://docs.genzcloud.site/) · [CLI](https://github.com/genzcloud-dev/genzcloud-cli) · [System status](https://genzcloud.site/status)

## Install

Requires Node.js 22.12 or newer (Node.js 24 recommended).

```bash
npm install https://github.com/genzcloud-dev/genzcloud-sdk-js/archive/refs/heads/main.tar.gz
```

This is the GitHub source package. It is not currently published to npm.

## Quick start

Public health requires no token:

```js
import { GenzcloudClient } from '@genzcloud-dev/sdk-js';

const publicClient = new GenzcloudClient();
console.log(await publicClient.health());
```

For authenticated operations, supply an **existing, authorized, scoped GENZCLOUD API session token** from your secure environment or authorized issuer. The hosted beta accepts the CLI-scoped bearer for supported routes, not a GitHub token or ordinary browser bearer. Sign in using the official CLI device authorization flow; user consent and human verification still apply. This SDK does not implement login, extract browser cookies, or read the CLI session file. CLI-issued sessions expire (currently up to 12 hours); do not assume a long-lived CI token service exists.

```js
import { GenzcloudClient } from '@genzcloud-dev/sdk-js';

const cloud = new GenzcloudClient({ token: process.env.GENZCLOUD_TOKEN });
const me = await cloud.getCurrentUser();
const projects = await cloud.listProjects();
console.log(me.name, projects.map(p => ({ id: p.id, name: p.name })));
```

Do not hardcode, log or commit tokens. Use Node only, never put a session token in frontend JavaScript. The SDK keeps the token in memory, does not default to reading environment variables or files, and rejects redirects.

## Deploy

Approved developer accounts can deploy supported static and React/Vite applications. Your existing project may use GitHub or ZIP. Deployment is a state-changing operation: examples below deliberately require explicit execution, not automatic setup.

```js
const project = await cloud.createProject({ name: 'my-site', kind: 'react-vite' });
const deployment = await cloud.deployZip(project.id, './my-site.zip');
const result = await cloud.waitForDeployment(project.id, deployment.id);
if (result.status !== 'live') throw new Error('Deployment did not go live');
console.log(result.url);
```

ZIP uploads first check the live server's limit. Exclude secrets, .git, and node_modules. See [deployment documentation](https://docs.genzcloud.site/deploy/zip/index.html).

For an existing GitHub-connected project (connect GitHub through the dashboard first):

```js
const deployment = await cloud.deployGitHub(projectId, {
  repo: 'owner/repository',
  branch: 'main',
});
console.log(await cloud.getDeployment(projectId, deployment.id));
```

## Client reference

| Method | Result |
| --- | --- |
| health() | Public health response |
| getCurrentUser() | Current authenticated user |
| getProjectDefaults() | Project defaults, including maxZipMb |
| listProjects() | All projects, automatic pagination (max 100 pages) |
| createProject({ name, kind }) | Created ZIP-source project |
| listDeployments(projectId) | All deployments for project |
| getDeployment(projectId, deploymentId) | Deployment detail |
| getDeploymentLogs(projectId, deploymentId) | Logs from deployment detail |
| deployZip(projectId, zipPath) | Queued ZIP deployment |
| deployGitHub(projectId, { repo, branch }) | Queued GitHub deployment |
| waitForDeployment(projectId, deploymentId, options?) | Terminal deployment state |

waitForDeployment returns terminal states including failures; always check status. It checks every four seconds by default and waits up to 15 minutes. Timeouts do not cancel deployments. Requests are not retried automatically, including rate-limit responses.

## Errors

```js
import { GenzcloudError } from '@genzcloud-dev/sdk-js';
try {
  await cloud.listProjects();
} catch (error) {
  if (error instanceof GenzcloudError) {
    console.error(error.code, error.status, error.message);
  } else {
    throw error;
  }
}
```

HTTP failures include a sanitized error code and status without echoing raw server messages or authorization headers.

## Local development

```js
const local = new GenzcloudClient({
  apiUrl: 'http://localhost:3001',
  token: process.env.LOCAL_GENZCLOUD_TOKEN
});
```

The API URL must be a plain HTTPS origin, or HTTP on local loopback for development. Supply a token only for the origin that issued it. The SDK automatically supplies the matching HTTPS Origin header on mutations and does not follow redirects.

## Development

```bash
npm run check
npm test
npm pack --dry-run
```

The tests use a local mock server and synthetic tokens; they do not deploy real sites or read credentials. The API contract is based on the official CLI v0.2.1 and developer docs. Server approval, quotas, rate limits, and malware scanning remain in force. General backend runtimes and payments remain disabled during Developer Beta.

No open-source license grant is implied by publication of this source.
