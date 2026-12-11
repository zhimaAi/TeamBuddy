package localserver

import (
	"context"
	"database/sql"

	"goteams-client/internal/executor"
)

// Resolve both overrides against the old CLI/model before changing channel configuration.
func resolveRemoteModelOptions(ctx context.Context, db *sql.DB, channelType, cliType, model, workDir string, input executor.ThinkingLevelInput, contextWindow executor.ContextWindowInput) (string, int, error) {
	var oldCLI, oldModel, oldWorkDir, oldLevel string
	var oldWindow int
	err := db.QueryRowContext(ctx, `SELECT cli_type, cli_model, workspace, thinking_level, context_window FROM gt_remote_channel_cli_configs WHERE channel_type=?`, channelType).Scan(&oldCLI, &oldModel, &oldWorkDir, &oldLevel, &oldWindow)
	if err != nil && err != sql.ErrNoRows {
		return "", 0, err
	}
	level := executor.ResolveThinkingLevel(input, cliType, model, oldCLI, oldModel, oldLevel)
	window := executor.ResolveContextWindow(contextWindow, cliType, model, oldCLI, oldModel, oldWindow)
	if input.Present || contextWindow.Present || cliType != oldCLI || model != oldModel || workDir != oldWorkDir {
		if err := executor.ValidateModelExecutionOptions(ctx, cliType, model, workDir, level, window); err != nil {
			return "", 0, err
		}
	}
	return level, window, nil
}
