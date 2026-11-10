# Reinforcement Seed

Creates skills with conversations, feedbacks, Uday conversations with JIT skills for testing reinforcement. Enables the `reinforced_agents` and `reinforcement_ui` feature flags.

## Usage

```bash
npx tsx scripts/seed/reinforcement/seed.ts --execute
```

To target a different workspace:

```bash
DEV_WORKSPACE_SID=MyWorkspace npx tsx scripts/seed/reinforcement/seed.ts --execute
```
