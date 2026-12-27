import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(import.meta.dirname, "../..");
const workflowPath = resolve(repoRoot, ".github/workflows/docker-ci.yml");

function extractLatestScript(workflow: string): string {
  const match =
    /node --input-type=module - <<'NODE'\r?\n([\s\S]*?)\r?\n[ \t]*NODE/.exec(
      workflow,
    );
  expect(
    match,
    "docker-ci.yml must contain the inline Node script that decides publish_latest",
  ).not.toBeNull();
  return match![1]!;
}

function runLatestCheck(
  script: string,
  opts: { releaseTag: string; isPrerelease?: boolean; publishedTags: string[] },
): string {
  const dir = mkdtempSync(join(tmpdir(), "docker-ci-test-"));
  const tagsFile = join(dir, "tags.txt");
  try {
    writeFileSync(tagsFile, `${opts.publishedTags.join("\n")}\n`, "utf8");
    return execFileSync(process.execPath, ["--input-type=module", "-"], {
      input: script,
      encoding: "utf8",
      env: {
        ...process.env,
        TAGS_FILE: tagsFile,
        RELEASE_TAG: opts.releaseTag,
        IS_PRERELEASE: String(opts.isPrerelease ?? false),
      },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("docker-ci workflow", () => {
  const workflow = readFileSync(workflowPath, "utf8");

  it("gates both image and manifest publishing behind release-check and the release environment", () => {
    expect(workflow).toContain("release-check:");
    expect(workflow).toContain("environment: release");

    const imageBlock =
      workflow
        .split("\n  docker-image:\n")[1]
        ?.split("\n  docker-manifest:\n")[0] ?? "";
    const manifestBlock = workflow.split("\n  docker-manifest:\n")[1] ?? "";

    expect(imageBlock).toContain("needs: release-check");
    expect(imageBlock).toContain("environment: release");
    expect(imageBlock).toContain(
      "type=raw,value=latest,enable=${{ needs.release-check.outputs.publish_latest == 'true' }}",
    );

    expect(manifestBlock).toContain("needs: [release-check, docker-image]");
    expect(manifestBlock).toContain("environment: release");
    expect(manifestBlock).toContain(
      "type=raw,value=latest,enable=${{ needs.release-check.outputs.publish_latest == 'true' }}",
    );
    expect(workflow).not.toContain("!github.event.release.prerelease");
  });

  describe("publish_latest semver check", () => {
    const script = extractLatestScript(workflow);

    it("publishes latest when the release is the highest stable semver tag", () => {
      expect(
        runLatestCheck(script, {
          releaseTag: "v0.3.0",
          publishedTags: ["v0.1.0", "v0.2.0", "v0.3.0"],
        }),
      ).toBe("true");
      expect(
        runLatestCheck(script, {
          releaseTag: "v0.10.0",
          publishedTags: ["v0.2.0", "v0.9.9", "v0.10.0"],
        }),
      ).toBe("true");
      expect(
        runLatestCheck(script, {
          releaseTag: "v1.0.0",
          publishedTags: [],
        }),
      ).toBe("true");
    });

    it("never rewinds latest for an older patch or minor release", () => {
      expect(
        runLatestCheck(script, {
          releaseTag: "v0.2.1",
          publishedTags: ["v0.1.0", "v0.2.0", "v0.2.1", "v0.3.0"],
        }),
      ).toBe("false");
      expect(
        runLatestCheck(script, {
          releaseTag: "v0.9.9",
          publishedTags: ["v0.2.0", "v0.9.9", "v0.10.0"],
        }),
      ).toBe("false");
      expect(
        runLatestCheck(script, {
          releaseTag: "v0.3.0",
          publishedTags: ["v1.0.0", "v0.3.0"],
        }),
      ).toBe("false");
    });

    it("never publishes latest for prereleases or non-semver tags", () => {
      expect(
        runLatestCheck(script, {
          releaseTag: "v0.4.0",
          isPrerelease: true,
          publishedTags: ["v0.3.0"],
        }),
      ).toBe("false");
      expect(
        runLatestCheck(script, {
          releaseTag: "v0.4.0-rc.1",
          isPrerelease: false,
          publishedTags: ["v0.3.0"],
        }),
      ).toBe("false");
      expect(
        runLatestCheck(script, {
          releaseTag: "v01.0.0",
          publishedTags: ["v0.3.0"],
        }),
      ).toBe("false");
      expect(
        runLatestCheck(script, {
          releaseTag: "nightly",
          publishedTags: ["v0.3.0"],
        }),
      ).toBe("false");
    });

    it("ignores non-semver or prerelease tags in the published list when comparing", () => {
      expect(
        runLatestCheck(script, {
          releaseTag: "v0.3.0",
          publishedTags: ["v0.2.0", "v0.4.0-rc.1", "latest-backup", "v0.3.0"],
        }),
      ).toBe("true");
    });
  });
});
