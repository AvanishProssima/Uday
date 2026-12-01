import { ArchiveSkillDialog } from "@app/components/skills/ArchiveSkillDialog";
import { useAppRouter } from "@app/lib/platform";
import { getSkillAvatarIcon } from "@app/lib/skill";
import { useUpdateSkillEditors } from "@app/lib/swr/skill_editors";
import { getSkillBuilderRoute } from "@app/lib/utils/router";
import type { SkillWithoutInstructionsAndToolsWithRelationsType } from "@app/types/assistant/skill_configuration";
import type { LightWorkspaceType, UserType } from "@app/types/user";
import {
  Button,
  Card,
  CardActionButton,
  Plus,
  Stars02,
  XClose,
} from "@uday-tt/sparkle";
import { useState } from "react";

type SuggestedSkillCardProps = {
  skill: SkillWithoutInstructionsAndToolsWithRelationsType;
  onMoreInfoClick: () => void;
  owner: LightWorkspaceType;
  user: UserType;
};

function SuggestedSkillCard({
  skill,
  onMoreInfoClick,
  owner,
  user,
}: SuggestedSkillCardProps) {
  const router = useAppRouter();
  const [isArchiveDialogOpen, setIsArchiveDialogOpen] = useState(false);
  const [isAddingSkill, setIsAddingSkill] = useState(false);
  const SkillAvatar = getSkillAvatarIcon(skill);
  const updateSkillEditors = useUpdateSkillEditors({
    owner,
    skillId: skill.sId,
  });

  const handleAddSkillClick = async () => {
    setIsAddingSkill(true);
    try {
      await updateSkillEditors({
        addEditorIds: [user.sId],
        removeEditorIds: [],
      });
      void router.push(getSkillBuilderRoute(owner.sId, skill.sId));
    } finally {
      setIsAddingSkill(false);
    }
  };

  return (
    <>
      <ArchiveSkillDialog
        skill={skill}
        isOpen={isArchiveDialogOpen}
        onClose={() => setIsArchiveDialogOpen(false)}
        owner={owner}
      />
      <Card
        variant="secondary"
        className="p-5"
        onClick={onMoreInfoClick}
        action={
          <CardActionButton
            size="icon"
            icon={XClose}
            onClick={(e) => {
              e.stopPropagation();
              setIsArchiveDialogOpen(true);
            }}
          />
        }
      >
        <div className="flex h-full w-full flex-col justify-between gap-3">
          <div className="flex flex-col gap-3">
            <SkillAvatar size="sm" />
            <div>
              <div className="truncate text-sm font-semibold text-foreground">
                {skill.name}
              </div>
              <p className="mt-1 line-clamp-2 text-[13.5px] leading-[1.45] text-muted-foreground">
                {skill.userFacingDescription}
              </p>
            </div>
          </div>
          <div>
            <Button
              size="sm"
              variant="outline"
              icon={Plus}
              label="Add skill"
              isLoading={isAddingSkill}
              onClick={(e) => {
                e.stopPropagation();
                void handleAddSkillClick();
              }}
            />
          </div>
        </div>
      </Card>
    </>
  );
}

type SuggestedSkillsSectionProps = {
  skills: SkillWithoutInstructionsAndToolsWithRelationsType[];
  onSkillClick: (
    skill: SkillWithoutInstructionsAndToolsWithRelationsType
  ) => void;
  owner: LightWorkspaceType;
  user: UserType;
};

export function SuggestedSkillsSection({
  skills,
  onSkillClick,
  owner,
  user,
}: SuggestedSkillsSectionProps) {
  if (skills.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-col gap-3 pb-2">
      <h4 className="flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
        Suggested skills
        <Stars02 className="h-3.5 w-3.5" />
      </h4>
      <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
        {skills.map((skill) => (
          <SuggestedSkillCard
            key={skill.sId}
            skill={skill}
            onMoreInfoClick={() => onSkillClick(skill)}
            owner={owner}
            user={user}
          />
        ))}
      </div>
    </div>
  );
}
