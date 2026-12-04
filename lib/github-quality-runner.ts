import { z } from "zod";
import {
	isSafeGitHubRef,
	isSafeGitHubRepository,
} from "@/lib/github-audit-runner";

const CONTROL_REPOSITORY = "TomasThrawat/flutter-foundry";
const WORKFLOW_FILE = "reusable-quality.yml";
const WORKFLOW_PATH = `.github/workflows/${WORKFLOW_FILE}`;
const API_ROOT = "https://api.github.com";
const MAX_DISPATCHES_PER_HOUR = 6;

type GitHubObject = Record<string, unknown>;
type WorkflowRun = {
	id: number;
	event: string;
	path: string;
	status: string;
	conclusion: string | null;
	created_at: string;
	html_url: string;
	head_branch: string;
	head_sha: string;
	updated_at?: string;
	run_attempt?: number;
};

type Registrar = <TInput>(
	name: string,
	title: string,
	description: string,
	schema: z.ZodType<TInput>,
	run: (input: TInput) => Promise<unknown> | unknown,
) => void;

function isObject(value: unknown): value is GitHubObject {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isSafeQualityRepository(value: string): boolean {
	return isSafeGitHubRepository(value) && value.split("/").length === 2;
}

export function isSafeQualityRef(value: string): boolean {
	return isSafeGitHubRef(value);
}

export function isQualityWorkflowRun(value: unknown): value is WorkflowRun {
	if (!isObject(value)) return false;
	return (
		typeof value.id === "number" &&
		Number.isSafeInteger(value.id) &&
		value.id > 0 &&
		value.event === "workflow_dispatch" &&
		value.path === WORKFLOW_PATH &&
		typeof value.status === "string" &&
		(value.conclusion === null || typeof value.conclusion === "string") &&
		typeof value.created_at === "string" &&
		typeof value.html_url === "string" &&
		typeof value.head_branch === "string" &&
		typeof value.head_sha === "string"
	);
}

function requireToken(): string {
	const token = process.env.GITHUB_AUDIT_TOKEN?.trim();
	if (!token) {
		throw new Error(
			"GitHub quality tools are not configured. Set GITHUB_AUDIT_TOKEN with Actions read/write and Contents read access to TomasThrawat/flutter-foundry, then redeploy.",
		);
	}
	return token;
}

async function githubRequest(
	token: string,
	path: string,
	init?: RequestInit,
): Promise<{ status: number; data: GitHubObject | null }> {
	const response = await fetch(API_ROOT + path, {
		...init,
		headers: {
			Accept: "application/vnd.github+json",
			"X-GitHub-Api-Version": "2022-11-28",
			Authorization: `Bearer ${token}`,
			...(init?.headers as Record<string, string> | undefined),
		},
		signal: AbortSignal.timeout(10_000),
		cache: "no-store",
	});
	const body = await response.text();
	let data: GitHubObject | null = null;
	if (body) {
		try {
			const parsed: unknown = JSON.parse(body);
			data = isObject(parsed) ? parsed : null;
		} catch {
			data = null;
		}
	}
	return { status: response.status, data };
}

function githubError(status: number, data: GitHubObject | null): Error {
	const message =
		typeof data?.message === "string" ? data.message.slice(0, 180) : "";
	if (status === 401)
		return new Error(
			"GitHub rejected GITHUB_AUDIT_TOKEN. Check that it is valid.",
		);
	if (status === 403)
		return new Error(
			"GitHub denied the request or its Actions rate limit was reached. Check token permissions.",
		);
	if (status === 404)
		return new Error(
			"The repository, ref, workflow, or workflow run was not found or is not accessible.",
		);
	return new Error(
		`GitHub API request failed (${status})${message ? `: ${message}` : "."}`,
	);
}

async function listWorkflowRuns(token: string): Promise<WorkflowRun[]> {
	const result = await githubRequest(
		token,
		`/repos/${CONTROL_REPOSITORY}/actions/workflows/${WORKFLOW_FILE}/runs?event=workflow_dispatch&per_page=100`,
	);
	if (result.status !== 200) throw githubError(result.status, result.data);
	const runs = result.data?.workflow_runs;
	return Array.isArray(runs) ? runs.filter(isQualityWorkflowRun) : [];
}

function delay(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

export function registerGithubQualityTools(register: Registrar) {
	register(
		"flutter_foundry_run_quality",
		"Run Flutter Foundry project quality checks",
		"Dispatch the reusable multi-language quality/build runner against a public GitHub repository and ref. check is read-only; auto applies allowlisted safe fixes only on the temporary Actions runner and never pushes changes. Supports Flutter/Dart, Gradle/Kotlin, Rust, Node.js/TypeScript, Python, Go, and shell. Requires GITHUB_AUDIT_TOKEN on the server; maximum 6 MCP-triggered runs per hour.",
		z
			.object({
				targetRepository: z
					.string()
					.min(3)
					.max(205)
					.refine(
						isSafeQualityRepository,
						"Use owner/repository for a public GitHub repository.",
					),
				targetRef: z
					.string()
					.min(1)
					.max(128)
					.refine(isSafeQualityRef, "Use a valid branch, tag, or commit ref."),
				mode: z.enum(["check", "auto"]).default("check"),
			})
			.strict(),
		async ({
			targetRepository,
			targetRef,
			mode,
		}: {
			targetRepository: string;
			targetRef: string;
			mode: "check" | "auto";
		}) => {
			const token = requireToken();
			const [owner, repo] = targetRepository.split("/");
			const encodedRepo = `${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
			const metadata = await githubRequest(token, `/repos/${encodedRepo}`);
			if (metadata.status !== 200)
				throw githubError(metadata.status, metadata.data);
			if (metadata.data?.visibility !== "public")
				throw new Error(
					"Only public repositories can be scanned by this workflow.",
				);
			if (metadata.data?.archived === true)
				throw new Error(
					"The target repository is archived. Select an active public repository.",
				);

			const commit = await githubRequest(
				token,
				`/repos/${encodedRepo}/commits/${encodeURIComponent(targetRef)}`,
			);
			if (commit.status !== 200) throw githubError(commit.status, commit.data);

			const existingRuns = await listWorkflowRuns(token);
			const now = Date.now();
			const recentCount = existingRuns.filter((run) => {
				const created = Date.parse(run.created_at);
				return Number.isFinite(created) && created >= now - 60 * 60 * 1000;
			}).length;
			if (recentCount >= MAX_DISPATCHES_PER_HOUR) {
				throw new Error(
					`The MCP quality-run limit was reached (${MAX_DISPATCHES_PER_HOUR} runs per hour).`,
				);
			}

			const knownRunIds = new Set(existingRuns.map((run) => run.id));
			const startedAt = Date.now();
			const dispatch = await githubRequest(
				token,
				`/repos/${CONTROL_REPOSITORY}/actions/workflows/${WORKFLOW_FILE}/dispatches`,
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						ref: "main",
						inputs: {
							target_repository: targetRepository,
							target_ref: targetRef,
							mode,
						},
					}),
				},
			);
			if (dispatch.status !== 204)
				throw githubError(dispatch.status, dispatch.data);

			let createdRun: WorkflowRun | undefined;
			for (let attempt = 0; attempt < 3 && !createdRun; attempt += 1) {
				await delay(700);
				const runs = await listWorkflowRuns(token);
				createdRun = runs
					.filter(
						(run) =>
							!knownRunIds.has(run.id) &&
							Date.parse(run.created_at) >= startedAt - 15_000,
					)
					.sort(
						(a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
					)[0];
			}

			return {
				status: "dispatched",
				mode,
				targetRepository,
				targetRef,
				...(createdRun
					? {
							runId: createdRun.id,
							runStatus: createdRun.status,
							runUrl: createdRun.html_url,
						}
					: {}),
				workflowUrl: `https://github.com/${CONTROL_REPOSITORY}/actions/workflows/${WORKFLOW_FILE}`,
				note:
					mode === "auto"
						? "Auto-fixes stay on the temporary GitHub Actions runner and are never committed or pushed. Review the workflow log for the diff."
						: "Check mode does not apply formatting or source fixes.",
			};
		},
	);

	register(
		"flutter_foundry_quality_run_status",
		"Get Flutter Foundry quality run status",
		"Retrieve the status and conclusion of a quality run dispatched by flutter_foundry_run_quality. Only runs from the Flutter Foundry reusable-quality workflow are accepted.",
		z
			.object({
				runId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
			})
			.strict(),
		async ({ runId }: { runId: number }) => {
			const token = requireToken();
			const result = await githubRequest(
				token,
				`/repos/${CONTROL_REPOSITORY}/actions/runs/${runId}`,
			);
			if (result.status !== 200) throw githubError(result.status, result.data);
			if (!isQualityWorkflowRun(result.data))
				throw new Error(
					"The requested run is not a manually dispatched Flutter Foundry quality workflow run.",
				);
			return {
				runId: result.data.id,
				status: result.data.status,
				conclusion: result.data.conclusion,
				createdAt: result.data.created_at,
				updatedAt: result.data.updated_at,
				workflowRef: result.data.head_branch,
				headSha: result.data.head_sha,
				runUrl: result.data.html_url,
				note:
					result.data.status === "completed"
						? "The run is complete. Open the run URL for per-language results and logs."
						: "The run is still in progress. Query this tool again with the same runId.",
			};
		},
	);
}
