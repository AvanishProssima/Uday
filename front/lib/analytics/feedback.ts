import type { ElasticsearchError } from "@app/lib/api/elasticsearch";
import { ANALYTICS_ALIAS_NAME, withEs } from "@app/lib/api/elasticsearch";
import type { AgentMessageAnalyticsFeedback } from "@app/types/assistant/analytics";
import type { Result } from "@app/types/shared/result";
import type { opensearchtypes as estypes } from "@opensearch-project/opensearch";

export async function updateAnalyticsFeedback(
  { documentId }: { documentId: string },
  feedbacks: AgentMessageAnalyticsFeedback[]
): Promise<Result<estypes.UpdateResponse, ElasticsearchError>> {
  return withEs(async (client) => {
    // OpenSearch client: the partial doc nests under `body`; unwrap `.body`
    // so the caller keeps the ES-8-shaped UpdateResponse.
    const response = await client.update<estypes.UpdateResponse>({
      index: ANALYTICS_ALIAS_NAME,
      id: documentId,
      body: { doc: { feedbacks } },
    });
    return response.body;
  });
}
