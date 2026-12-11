-- +goose Up
ALTER TABLE gt_pipeline_steps ADD COLUMN context_window INTEGER NOT NULL DEFAULT 0;
ALTER TABLE gt_cloud_pipeline_step_execution ADD COLUMN context_window INTEGER NOT NULL DEFAULT 0;
ALTER TABLE gt_expert_group_members ADD COLUMN context_window INTEGER NOT NULL DEFAULT 0;
ALTER TABLE gt_task_steps ADD COLUMN context_window INTEGER NOT NULL DEFAULT 0;
ALTER TABLE gt_cli_sessions ADD COLUMN context_window INTEGER NOT NULL DEFAULT 0;
ALTER TABLE gt_cli_sessions ADD COLUMN context_window_sent INTEGER NOT NULL DEFAULT 0;
ALTER TABLE gt_cli_sessions ADD COLUMN context_window_resolution TEXT NOT NULL DEFAULT 'inherit';
ALTER TABLE gt_remote_channel_cli_configs ADD COLUMN context_window INTEGER NOT NULL DEFAULT 0;
ALTER TABLE gt_task_execution_history ADD COLUMN context_window INTEGER NOT NULL DEFAULT 0;
ALTER TABLE gt_tasks ADD COLUMN vibe_coding_thinking_level TEXT NOT NULL DEFAULT '';
ALTER TABLE gt_tasks ADD COLUMN vibe_coding_context_window INTEGER NOT NULL DEFAULT 0;
