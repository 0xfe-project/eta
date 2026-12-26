-- Concrete workspace adapter id (`git-twig`, `git-worktree`, `layerfs`, `local`, `jj`, …)
-- alongside `workspace_mode` (`worktree` | `local`). Null on legacy rows resolves compatibly at runtime.
ALTER TABLE task ADD COLUMN workspace_adapter TEXT;
