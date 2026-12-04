import assert from "node:assert/strict";
import { test } from "node:test";
import {
	isQualityWorkflowRun,
	isSafeQualityRef,
	isSafeQualityRepository,
} from "../lib/github-quality-runner";

test("accepts owner/repository targets", () => {
	assert.equal(isSafeQualityRepository("TomasThrawat/flutter-foundry"), true);
	assert.equal(isSafeQualityRepository("google/osv-scanner"), true);
});

test("rejects malformed or path-like repository targets", () => {
	for (const value of [
		"",
		"owner",
		"owner/repo/path",
		"../owner/repo",
		"owner/../repo",
		"owner/repo?x=1",
		"owner/repo name",
	]) {
		assert.equal(isSafeQualityRepository(value), false, value);
	}
});

test("accepts ordinary branch, tag, and commit refs", () => {
	for (const value of [
		"main",
		"feature/quality-tools",
		"release/1.2.0",
		"a1b2c3d4",
	]) {
		assert.equal(isSafeQualityRef(value), true, value);
	}
});

test("rejects unsafe Git refs", () => {
	for (const value of [
		"",
		"../main",
		"main..secret",
		"refs//heads/main",
		"-option",
		"main/",
		"bad ref",
		"refs/heads/main.lock",
	]) {
		assert.equal(isSafeQualityRef(value), false, value);
	}
});

test("accepts only dispatched runs from the reusable quality workflow", () => {
	const valid = {
		id: 123,
		event: "workflow_dispatch",
		path: ".github/workflows/reusable-quality.yml",
		status: "in_progress",
		conclusion: null,
		created_at: "2026-12-04T17:00:00Z",
		html_url:
			"https://github.com/TomasThrawat/flutter-foundry/actions/runs/123",
		head_branch: "main",
		head_sha: "a".repeat(40),
	};
	assert.equal(isQualityWorkflowRun(valid), true);
	assert.equal(
		isQualityWorkflowRun({ ...valid, path: ".github/workflows/ci.yml" }),
		false,
	);
	assert.equal(isQualityWorkflowRun({ ...valid, event: "push" }), false);
	assert.equal(isQualityWorkflowRun({ ...valid, id: -1 }), false);
});
