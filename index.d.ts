export interface ClientOptions {
  /** API origin only (HTTPS, or HTTP on local loopback). */
  apiUrl?: string;
  /** Existing authorized session token. Never stored or printed by the SDK. */
  token?: string;
}
export type ProjectKind = 'html' | 'static' | 'react-vite' | 'auto';
export interface Health { ok?: boolean; version?: string; mode?: string; [key: string]: unknown; }
export interface User { id: string; email: string; name?: string; role?: string; [key: string]: unknown; }
export interface ProjectDefaults { maxZipMb: number; [key: string]: unknown; }
export interface Project { id: string; name: string; slug?: string; kind?: string; status?: string; defaultDomain?: string; [key: string]: unknown; }
export interface Deployment { id: string; projectId?: string; status: string; attempt?: number; url?: string | null; createdAt?: string; [key: string]: unknown; }
export interface DeploymentLog { ts?: string; stream?: string; step?: string; line: string; [key: string]: unknown; }
export interface CreateProjectOptions { name: string; kind?: ProjectKind; }
export interface GitHubDeployOptions { repo: string; branch: string; }
export interface WaitOptions { timeoutMs?: number; intervalMs?: number; }
export class GenzcloudError extends Error {
  readonly name: 'GenzcloudError';
  readonly code: string;
  readonly status: number | null;
  constructor(message: string, details?: {code?: string; status?: number | null});
}
export class GenzcloudClient {
  constructor(options?: ClientOptions);
  readonly apiUrl: string;
  health(): Promise<Health>;
  getCurrentUser(): Promise<User>;
  getProjectDefaults(): Promise<ProjectDefaults>;
  listProjects(): Promise<Project[]>;
  createProject(options: CreateProjectOptions): Promise<Project>;
  listDeployments(projectId: string): Promise<Deployment[]>;
  getDeployment(projectId: string, deploymentId: string): Promise<Deployment>;
  getDeploymentLogs(projectId: string, deploymentId: string): Promise<DeploymentLog[]>;
  deployZip(projectId: string, zipPath: string): Promise<Deployment>;
  deployGitHub(projectId: string, options: GitHubDeployOptions): Promise<Deployment>;
  waitForDeployment(projectId: string, deploymentId: string, options?: WaitOptions): Promise<Deployment>;
}
