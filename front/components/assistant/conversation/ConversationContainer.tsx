import type { WorkspaceLimit } from "@app/components/app/ReachedLimitPopup";
import {
  getWorkspaceLimitForSubmitError,
  ReachedLimitPopup,
} from "@app/components/app/ReachedLimitPopup";
import { ActivationNextSteps } from "@app/components/assistant/conversation/ActivationNextSteps";
import { ConversationViewer } from "@app/components/assistant/conversation/ConversationViewer";
import { InputBar } from "@app/components/assistant/conversation/input_bar/InputBar";
import { useWelcomeTourGuide } from "@app/components/assistant/WelcomeTourGuideProvider";
import { DropzoneContainer } from "@app/components/misc/DropzoneContainer";
import { UserMenu } from "@app/components/UserMenu";
import { useConversations } from "@app/hooks/conversations";
import { useActiveConversationId } from "@app/hooks/useActiveConversationId";
import { useCreateConversationWithMessage } from "@app/hooks/useCreateConversationWithMessage";
import { useIsMac } from "@app/hooks/useKeyboardShortcutLabel";
import { useSendNotification } from "@app/hooks/useNotification";
import { useFeatureFlags } from "@app/lib/auth/AuthContext";
import { getRandomGreetingForName } from "@app/lib/client/greetings";
import type { UdayError } from "@app/lib/error";
import { useAppRouter } from "@app/lib/platform";
import { useIsMobile } from "@app/lib/swr/useIsMobile";
import { useUser, useWorkspaceUsageStatus } from "@app/lib/swr/user";
import { classNames } from "@app/lib/utils";
import { getConversationRoute } from "@app/lib/utils/router";
import type {
  ConversationListItemType,
  SubmitMessageError,
} from "@app/types/assistant/conversation";
import type { RichMention } from "@app/types/assistant/mentions";
import { toMentionType } from "@app/types/assistant/mentions";
import type { ModelSelectionType } from "@app/types/assistant/models/types";
import type { ContentFragmentsType } from "@app/types/content_fragment";
import type { SubscriptionType } from "@app/types/plan";
import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";
import { assertNeverAndIgnore } from "@app/types/shared/utils/assert_never";
import type { UserType, WorkspaceType } from "@app/types/user";
import { getWorkspaceDefaultAgentId, isAdmin } from "@app/types/user";
import {
  Button,
  Card,
  Lightbulb04,
  Page,
  ScrollArea,
  XClose,
} from "@uday-tt/sparkle";
import { useCallback, useEffect, useState } from "react";

interface ConversationContainerProps {
  owner: WorkspaceType;
  subscription: SubscriptionType;
  user: UserType;
  conversationId?: string | null;
  clientSideMCPServerIds?: string[];
  suggestion?: {
    id: string;
    title: string;
    description: string;
  };
  onDismissSuggestion?: (suggestionId: string) => void;
}

export function ConversationContainerVirtuoso({
  owner,
  subscription,
  user,
  conversationId: conversationIdProp,
  clientSideMCPServerIds,
  suggestion,
  onDismissSuggestion,
}: ConversationContainerProps) {
  const conversationIdFromRouter = useActiveConversationId();
  const activeConversationId =
    conversationIdProp !== undefined
      ? conversationIdProp
      : conversationIdFromRouter;

  const [limitReachedCode, setLimitReachedCode] =
    useState<WorkspaceLimit | null>(null);

  const router = useAppRouter();

  const sendNotification = useSendNotification();

  const { hasFeature } = useFeatureFlags();
  const isMac = useIsMac();
  const workspaceDefaultAgentId = hasFeature("workspace_default_agent")
    ? getWorkspaceDefaultAgentId(owner)
    : null;

  const { mutateConversations } = useConversations({
    workspaceId: owner.sId,
    options: { disabled: true },
  });

  const createConversationWithMessage = useCreateConversationWithMessage({
    owner,
    user,
  });

  const [isSubmitting, setIsSubmitting] = useState(false);

  // A seatless member can never send a message. We surface this up-front rather
  // than relying on the deferred background message-post failure, which lands
  // after navigation and would otherwise leave behind an empty conversation.
  const { userBlockedReason } = useWorkspaceUsageStatus({
    owner,
  });

  // Maps a message-send failure to the right surface: blocking limits (no seat,
  // credits, per-user cap, plan limit) open the dedicated popup, everything else
  // is a transient error shown as a notification.
  const handleSubmitMessageError = useCallback(
    (error: SubmitMessageError) => {
      const limitCode = getWorkspaceLimitForSubmitError(error.type);
      if (limitCode) {
        setLimitReachedCode(limitCode);
      } else {
        sendNotification({
          title: error.title,
          description: error.message,
          type: "error",
        });
      }
    },
    [sendNotification]
  );

  const handleConversationCreation = useCallback(
    async (
      input: string,
      mentions: RichMention[],
      contentFragments: ContentFragmentsType,
      selectedMCPServerViewIds?: string[],
      selectedSpaceIds?: string[],
      modelSelection?: ModelSelectionType
    ): Promise<Result<undefined, UdayError>> => {
      if (isSubmitting) {
        return new Err({
          code: "internal_error",
          name: "AlreadySubmitting",
          message: "Already submitting",
        });
      }

      // Pre-check blocking conditions before creating the conversation.
      // With deferMessage:true the message posts after navigation, so backend
      // errors arrive too late and leave an empty conversation behind.
      // userBlockedReason comes directly from isUserBlocked on the server —
      // no blocking logic lives here.
      if (userBlockedReason) {
        let limitCode: WorkspaceLimit;
        switch (userBlockedReason) {
          case "no_seat":
            limitCode = "no_seat";
            break;
          case "user_cap_reached":
            limitCode = "user_credits_exhausted";
            break;
          case "credits_exhausted":
            limitCode = "pool_credits_exhausted";
            break;
          default:
            assertNeverAndIgnore(userBlockedReason);
            limitCode = "pool_credits_exhausted";
            break;
        }
        setLimitReachedCode(limitCode);
        return new Err({
          code: "internal_error",
          name: "UserBlocked",
          message: "You are not allowed to send messages.",
        });
      }

      setIsSubmitting(true);

      const conversationRes = await createConversationWithMessage({
        messageData: {
          input,
          mentions: mentions.map(toMentionType),
          contentFragments,
          clientSideMCPServerIds,
          selectedMCPServerViewIds,
          selectedSpaceIds,
          richMentions: mentions,
          modelSelection,
        },
        // Navigate as soon as the conversation exists; the first message is posted
        // in the background by useCreateConversationWithMessage. Background-post
        // failures (e.g. no seat, credits) are surfaced through `onError` so the
        // same blocking popup shows even though the conversation already exists.
        deferMessage: true,
        onError: handleSubmitMessageError,
      });

      setIsSubmitting(false);

      if (conversationRes.isErr()) {
        handleSubmitMessageError(conversationRes.error);

        return new Err({
          code: "internal_error",
          name: conversationRes.error.title,
          message: conversationRes.error.message,
        });
      } else {
        // We start the push before creating the message to optimize for instantaneity as well.
        await router.push(
          getConversationRoute(owner.sId, conversationRes.value.sId),
          undefined,
          { shallow: true }
        );

        await mutateConversations(
          (currentData: ConversationListItemType[] | undefined) => [
            // Prepend so the new conversation appears at the top of the DESC-sorted list.
            conversationRes.value,
            ...(currentData ?? []),
          ],
          { revalidate: false }
        );

        return new Ok(undefined);
      }
    },
    [
      isSubmitting,
      userBlockedReason,
      mutateConversations,
      owner,
      router,
      handleSubmitMessageError,
      createConversationWithMessage,
      clientSideMCPServerIds,
    ]
  );

  const [greeting, setGreeting] = useState<string>("");
  useEffect(() => {
    setGreeting(getRandomGreetingForName(user.firstName));
  }, [user]);

  // Full user shape (with workspaces) for the home account chip.
  const { user: userWithWorkspaces } = useUser();

  const { startConversationRef } = useWelcomeTourGuide();
  const isMobile = useIsMobile();

  // Forces a full remount of ConversationViewer (Virtuoso list, messages, InputBar)
  // when switching conversations.
  const conversationViewerKey = activeConversationId;

  const body = (
    <DropzoneContainer
      description="Drag and drop your text files (txt, doc, pdf) and image files (jpg, png) here."
      title="Attach files to the conversation"
    >
      {activeConversationId ? (
        <ConversationViewer
          owner={owner}
          user={user}
          conversationId={activeConversationId}
          setLimitReachedCode={setLimitReachedCode}
          limitReachedCode={limitReachedCode}
          key={conversationViewerKey}
          clientSideMCPServerIds={clientSideMCPServerIds}
        />
      ) : (
        <div className="relative isolate flex min-h-full w-full flex-col items-center justify-center">
          {/* Soft blue/green wash behind the composer, per the approved home
             design; token-driven so it follows the theme ramp. */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-80"
            style={{
              backgroundImage:
                "radial-gradient(62% 64% at 50% 42%, color-mix(in srgb, var(--color-blue-400) 16%, transparent) 0%, color-mix(in srgb, var(--color-blue-400) 8%, transparent) 36%, transparent 74%), radial-gradient(46% 52% at 24% 62%, color-mix(in srgb, var(--color-green-500) 13%, transparent) 0%, color-mix(in srgb, var(--color-green-500) 6%, transparent) 40%, transparent 74%)",
              filter: "blur(14px)",
            }}
          />
          {/* The navigation panel is closed on the home screen (near-empty by
             design), so the account menu gets its own anchor here. */}
          {userWithWorkspaces && (
            <div className="absolute right-0 top-0 z-30 hidden md:block">
              <UserMenu
                user={userWithWorkspaces}
                owner={owner}
                subscription={subscription}
              />
            </div>
          )}
          <div
            id="agent-input-header"
            className="flex h-fit w-full max-w-conversation flex-col items-center justify-end gap-4 py-4"
            ref={startConversationRef}
          >
            <div className="flex w-full justify-center">
              <ActivationNextSteps owner={owner} />
            </div>
            <Page.Header title={greeting} />
          </div>
          <div
            className={classNames(
              "sticky bottom-0 z-20 flex max-h-dvh w-full",
              "pb-2",
              "md:w-full md:max-w-conversation md:pb-4"
            )}
          >
            <InputBar
              owner={owner}
              user={user}
              onSubmit={handleConversationCreation}
              draftKey="home-new-conversation"
              disableAutoFocus={false}
              defaultAgentId={workspaceDefaultAgentId}
            />
          </div>
          <p className="mt-6 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 pb-4 text-sm text-muted-foreground">
            <span>
              <span className="font-medium text-foreground">@</span> mentions an
              agent or a colleague
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <span className="font-medium text-foreground">
                {isMac ? "⌘K" : "Ctrl K"}
              </span>{" "}
              searches everything
            </span>
          </p>

          {suggestion && (
            <div className="w-full max-w-conversation mt-1">
              <Card
                variant="highlight"
                size="md"
                containerClassName="w-full group"
              >
                <div className="flex w-full flex-col gap-2 text-sm">
                  <div className="flex w-full items-center gap-2 font-semibold text-highlight-600">
                    <Lightbulb04 className="text-highlight-600 h-5 w-5" />
                    <div className="w-full">{suggestion.title}</div>
                    <div className="opacity-0 transition-opacity group-hover:opacity-100">
                      <Button
                        variant="ghost"
                        size="xs"
                        icon={XClose}
                        tooltip="Dismiss"
                        onClick={() => onDismissSuggestion?.(suggestion.id)}
                        className="text-highlight-600"
                      />
                    </div>
                  </div>
                  <div className="text-sm text-muted-foreground">
                    {suggestion.description}
                  </div>
                </div>
              </Card>
            </div>
          )}
        </div>
      )}
      <ReachedLimitPopup
        isAdmin={isAdmin(owner)}
        isOpened={!!limitReachedCode}
        onClose={() => setLimitReachedCode(null)}
        subscription={subscription}
        owner={owner}
        code={limitReachedCode ?? "message_limit"}
      />
    </DropzoneContainer>
  );

  // we wrap the body in a div to avoid a bug with the virtuoso scrolling
  // when there is no active conversation
  return activeConversationId ? (
    body
  ) : isMobile ? (
    <div className="px-4">{body}</div>
  ) : (
    <ScrollArea className="px-4 md:px-8">{body}</ScrollArea>
  );
}
