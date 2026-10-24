import { apiErrorToUdayError } from "../errors/errors";
import type { UdayAPI } from "../index";
import type { ConversationInfo, CreateConversationParams } from "./types";

function toConversationInfo(conversation: {
  sId: string;
  title: string | null;
  visibility: string;
  created: number;
  updated?: number;
}): ConversationInfo {
  return {
    id: conversation.sId,
    title: conversation.title,
    visibility: conversation.visibility,
    created: conversation.created,
    updated: conversation.updated ?? conversation.created,
  };
}

export class ConversationsAPI {
  private _client: UdayAPI;

  constructor(client: UdayAPI) {
    this._client = client;
  }

  async create(
    params: CreateConversationParams = {}
  ): Promise<ConversationInfo> {
    const result = await this._client.createConversation({
      title: params.title ?? null,
      visibility: params.visibility ?? "unlisted",
    });

    if (result.isErr()) {
      throw apiErrorToUdayError(result.error);
    }

    return toConversationInfo(result.value.conversation);
  }

  async get(conversationId: string): Promise<ConversationInfo> {
    const result = await this._client.getConversation({ conversationId });

    if (result.isErr()) {
      throw apiErrorToUdayError(result.error);
    }

    return toConversationInfo(result.value);
  }

  async list(): Promise<ConversationInfo[]> {
    const result = await this._client.getConversations();

    if (result.isErr()) {
      throw apiErrorToUdayError(result.error);
    }

    return result.value.map(toConversationInfo);
  }
}
