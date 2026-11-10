import type { ToolHandlerExtra } from "@app/lib/actions/mcp_internal_actions/tool_definition";
import { createGithubTools } from "@app/lib/api/actions/servers/github/tools";
import { createResourceTest } from "@app/tests/utils/generic_resource_tests";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { graphqlMock } = vi.hoisted(() => ({
  graphqlMock: vi.fn(),
}));

vi.mock("@octokit/core", () => ({
  Octokit: class {
    graphql = graphqlMock;
  },
}));

const pageInfo = {
  hasNextPage: false,
  endCursor: null,
  startCursor: null,
  hasPreviousPage: false,
};

const pullRequest = {
  number: 1,
  title: "Team review",
  state: "OPEN",
  createdAt: "2026-07-22T00:00:00Z",
  updatedAt: "2026-07-22T00:00:00Z",
  mergedAt: null,
  closedAt: null,
  author: { login: "octocat" },
  baseRefName: "main",
  headRefName: "feature",
  additions: 1,
  deletions: 0,
  changedFiles: 1,
  labels: { nodes: [] },
  assignees: { nodes: [] },
  comments: { totalCount: 0 },
  reviews: { totalCount: 0 },
};

const searchResponse = {
  search: {
    issueCount: 1,
    pageInfo,
    nodes: [
      {
        ...pullRequest,
        __typename: "PullRequest",
        body: "",
        url: "https://github.com/prossima-ai/Beta-App-ProssimaAI/pull/1",
        repository: { owner: { login: "uday-tt" }, name: "uday" },
      },
    ],
  },
};

const listResponse = {
  repository: {
    pullRequests: {
      pageInfo,
      nodes: [pullRequest],
    },
  },
};

describe("GitHub pull request tools", () => {
  beforeEach(() => {
    graphqlMock.mockReset();
  });

  it.each([
    ["search_advanced", { query: "is:pr" }, searchResponse],
    ["list_pull_requests", { owner: "uday-tt", repo: "uday" }, listResponse],
  ])("retries %s without review requests when GitHub denies team details", async (toolName, params, response) => {
    const reviewerAccessError = Object.assign(
      new Error("Resource not accessible by integration"),
      {
        errors: [
          {
            type: "FORBIDDEN",
            path: [
              "repository",
              "pullRequests",
              "nodes",
              0,
              "reviewRequests",
              "nodes",
              0,
              "requestedReviewer",
              "slug",
            ],
          },
        ],
      }
    );
    graphqlMock.mockRejectedValueOnce(reviewerAccessError);
    graphqlMock.mockResolvedValueOnce(response);

    const { authenticator } = await createResourceTest({ role: "admin" });
    const tool = createGithubTools(authenticator).find(
      ({ name }) => name === toolName
    );
    if (!tool) {
      throw new Error(`Tool not found: ${toolName}`);
    }

    const extra: Omit<ToolHandlerExtra, "runContext"> = {
      auth: authenticator,
      authInfo: {
        token: "github-token",
        clientId: "github-client",
        scopes: [],
      },
      requestId: "github-reviewer-test",
      sendNotification: async () => {},
      sendRequest: async () => {
        throw new Error("Unexpected MCP request");
      },
      signal: new AbortController().signal,
    };

    // @ts-expect-error These handlers do not read runContext.
    const result = await tool.handler(params, extra);

    expect(result.isOk()).toBe(true);
    expect(graphqlMock).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining(
        "reviewRequests(first: 10) @include(if: $includeReviewRequests)"
      ),
      expect.objectContaining({ includeReviewRequests: true })
    );
    expect(graphqlMock).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining(
        "reviewRequests(first: 10) @include(if: $includeReviewRequests)"
      ),
      expect.objectContaining({ includeReviewRequests: false })
    );
    if (result.isOk()) {
      expect(result.value[1]).toMatchObject({
        type: "text",
        text: expect.stringContaining('"reviewRequests": []'),
      });
    }
  });

  // Live failure class (2026-11-04, conversation 283): the GitHub toolset was
  // enabled but never OAuth-connected, so the MCP transport carried no
  // credentials and every search executed anonymously — public results
  // "worked" while user-scoped queries (user:@me, org:...) silently returned
  // nothing. Tools must refuse instead of misleading the agent.
  it("refuses to execute when the tool runs without a connection token", async () => {
    const { authenticator } = await createResourceTest({ role: "admin" });

    for (const toolName of ["search_advanced", "get_issue", "create_issue"]) {
      const tool = createGithubTools(authenticator).find(
        ({ name }) => name === toolName
      );
      if (!tool) {
        throw new Error(`Tool not found: ${toolName}`);
      }

      const extra: Omit<ToolHandlerExtra, "runContext"> = {
        auth: authenticator,
        authInfo: undefined,
        requestId: "github-unconnected-test",
        sendNotification: async () => {},
        sendRequest: async () => {
          throw new Error("Unexpected MCP request");
        },
        signal: new AbortController().signal,
      };

      // @ts-expect-error These handlers do not read runContext.
      const result = await tool.handler({ query: "user:@me" }, extra);

      expect(result.isErr()).toBe(true);
      if (result.isErr()) {
        expect(result.error.message).toContain("not connected");
        expect(result.error.message).toContain("Connect GitHub");
      }
    }

    expect(graphqlMock).not.toHaveBeenCalled();
  });

  it("refuses to execute when the connection token is empty", async () => {
    const { authenticator } = await createResourceTest({ role: "admin" });
    const tool = createGithubTools(authenticator).find(
      ({ name }) => name === "search_advanced"
    );
    if (!tool) {
      throw new Error(`Tool not found: search_advanced`);
    }

    const extra: Omit<ToolHandlerExtra, "runContext"> = {
      auth: authenticator,
      authInfo: { token: "", clientId: "github-client", scopes: [] },
      requestId: "github-empty-token-test",
      sendNotification: async () => {},
      sendRequest: async () => {
        throw new Error("Unexpected MCP request");
      },
      signal: new AbortController().signal,
    };

    // @ts-expect-error These handlers do not read runContext.
    const result = await tool.handler({ query: "user:@me" }, extra);

    expect(result.isErr()).toBe(true);
    expect(graphqlMock).not.toHaveBeenCalled();
  });
});
