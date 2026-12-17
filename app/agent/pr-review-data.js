"use strict";

const { StepError } = require("./git-runner");

const THREADS_QUERY = `query($owner: String!, $repo: String!, $number: Int!, $endCursor: String) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $number) {
      reviewThreads(first: 100, after: $endCursor) {
        pageInfo { hasNextPage endCursor }
        nodes {
          isResolved isOutdated
          comments(first: 1) { nodes { body commit { oid } path url } }
        }
      }
    }
  }
}`;

const noFinding = /^(?:lgtm|looks good(?: to me)?|no (?:issues|findings)(?: found)?|approved)[.!\s]*$/i;
const useful = (body) => typeof body === "string" && body.trim() && !noFinding.test(body.trim());
const unavailable = () => new StepError("최신 커밋의 리뷰 지적을 확인하지 못했어요");

function ghRepo(pr) {
  const match = /^https:\/\/([a-z0-9.-]+)\/([a-z0-9_.-]+)\/([a-z0-9_.-]+)\/pull\/(\d+)$/i.exec(pr.url);
  if (!match || !Number.isSafeInteger(pr.number) || pr.number <= 0 || String(pr.number) !== match[4]) throw unavailable();
  return { hostname: match[1], owner: match[2], repo: match[3] };
}

function issueFinding(body, head) {
  if (!useful(body)) return false;
  const summary = /<!-- codex-review-state:v1 (.+?) -->/.exec(body);
  if (summary) {
    const state = JSON.parse(summary[1]);
    return [state.code_review, state.security_review].some(
      // 실패한 리뷰(사용량 한도 등)도 표식은 true로 온다. 지적이 아니다.
      (review) => review?.commit_sha === head && review.status !== "failed" && review.has_unresolved_findings === true,
    );
  }
  // PR conversation comments have no GitHub commit metadata. Require an explicit link to this HEAD.
  return body.includes(head);
}

async function collectReviewData(execGh, pr) {
  const { hostname, owner, repo } = ghRepo(pr);
  const head = pr.headRefOid;
  const query = (...args) => execGh("api", "--hostname", hostname, "--paginate", "--slurp", ...args)
    .then(({ stdout }) => JSON.parse(stdout));
  try {
    const reviewPages = await query(`repos/${owner}/${repo}/pulls/${pr.number}/reviews?per_page=100`);
    const threadPages = await query("graphql", "-f", `query=${THREADS_QUERY}`, "-f", `owner=${owner}`, "-f", `repo=${repo}`, "-F", `number=${pr.number}`);
    const issuePages = await query(`repos/${owner}/${repo}/issues/${pr.number}/comments?per_page=100`);
    if (![reviewPages, issuePages].every((pages) => Array.isArray(pages) && pages.every(Array.isArray))
      || !Array.isArray(threadPages) || !threadPages.length) throw unavailable();

    const findings = reviewPages.flat()
      .filter((review) => review.commit_id === head && ["CHANGES_REQUESTED", "COMMENTED", "APPROVED"].includes(review.state) && useful(review.body))
      .map((review) => ({ type: "review", body: review.body, url: review.html_url }));
    for (const page of threadPages) {
      const threads = page.data?.repository?.pullRequest?.reviewThreads?.nodes;
      if (page.errors?.length || !Array.isArray(threads)) throw unavailable();
      for (const thread of threads) {
        if (thread.isResolved || thread.isOutdated) continue;
        const comment = thread.comments.nodes[0];
        if (comment?.commit?.oid === head && useful(comment.body)) {
          findings.push({ type: "inline", body: comment.body, path: comment.path, url: comment.url });
        }
      }
    }
    for (const comment of issuePages.flat()) {
      if (issueFinding(comment.body, head)) findings.push({ type: "conversation", body: comment.body, url: comment.html_url });
    }
    return findings;
  } catch (error) {
    if (error instanceof StepError && error.code === "EXECUTION_TIMEOUT") throw error;
    throw unavailable();
  }
}

module.exports = { collectReviewData };
