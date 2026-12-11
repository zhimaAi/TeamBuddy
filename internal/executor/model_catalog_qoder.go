package executor

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
)

var qoderCatalogSlots = make(chan struct{}, 4)

func init() {
	RegisterModelCatalogResolver(CLITypeQoder, qoderCatalogResolver(CLITypeQoder))
	RegisterModelCatalogResolver(CLITypeQoderCN, qoderCatalogResolver(CLITypeQoderCN))
}

func qoderCatalogResolver(cliType string) ModelCatalogResolver {
	return func(ctx context.Context, execPath, _, _ string) (CLIModelCatalog, error) {
		return resolveQoderCatalog(ctx, cliType, execPath)
	}
}

func resolveQoderCatalog(ctx context.Context, cliType, execPath string) (CLIModelCatalog, error) {
	catalog := unknownCatalog(nil)
	select {
	case qoderCatalogSlots <- struct{}{}:
		defer func() { <-qoderCatalogSlots }()
	default:
		return catalog, ErrThinkingUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	// SDK 模式只打开目录查询连接。隔离 cwd，不加载任务目录或创建原生会话。
	dir, err := os.MkdirTemp("", "teambuddy-qoder-catalog-")
	if err != nil {
		return catalog, err
	}
	defer os.RemoveAll(dir)
	settingsPath := filepath.Join(dir, "settings.json")
	if err := os.WriteFile(settingsPath, []byte(`{"disableAllHooks":true,"mcpServers":{}}`), 0600); err != nil {
		return catalog, err
	}
	mcpPath := filepath.Join(dir, "mcp.json")
	if err := os.WriteFile(mcpPath, []byte(`{"mcpServers":{}}`), 0600); err != nil {
		return catalog, err
	}
	rpc, err := startCatalogRPCWithEnv(ctx, execPath, dir, false, map[string]string{"QODER_AGENT_SDK_DAEMON": "1"},
		"--sdk", "--bare", "--settings", settingsPath, "--strict-mcp-config", "--mcp-config", mcpPath)
	if err != nil {
		return catalog, err
	}
	defer rpc.close()
	code, err := qoderCatalogRequest(rpc, "initialize", map[string]any{
		"daemon_protocol_version": 2,
		"sdk_version":             "1.0.61",
		"capabilities":            []string{"multi_session_v2"},
		"auth":                    map[string]string{"type": "qodercli"},
	}, nil)
	var response struct {
		Models []qoderCatalogModel `json:"models"`
	}
	initialized := err == nil
	if initialized {
		code, err = qoderCatalogRequest(rpc, "get_models", map[string]any{"fetchStrategy": "live"}, &response)
	}
	if err != nil {
		switch code {
		case "AUTH_REQUIRED", "AUTH_PAYLOAD_REQUIRED":
			catalog.Meta.Reason = "login_required"
			// 已配置的本机 BYOK 可独立于内置模型登录使用。
			catalog = appendCatalogNames(catalog, qoderSettingsModelIDs(cliType))
			if len(catalog.Options) > 0 {
				return catalog, nil
			}
		case "PROTOCOL_VERSION_UNSUPPORTED":
			catalog.Meta.Reason = "unsupported_version"
		case "":
			if !initialized && ctx.Err() == nil && qoderOlderThanVerifiedSDK(detectVersion(ctx, execPath)) {
				catalog.Meta.Reason = "unsupported_version"
			}
		}
		return catalog, err
	}
	if response.Models == nil {
		return catalog, ErrThinkingUnavailable
	}
	catalog = parseQoderCatalog(response.Models, qoderSettingsModelIDs(cliType))
	if len(catalog.Options) == 0 {
		catalog.Meta.Reason = "no_available_models"
	}
	return catalog, nil
}

func qoderOlderThanVerifiedSDK(version string) bool {
	parts := strings.Split(strings.SplitN(version, "-", 2)[0], ".")
	if len(parts) != 3 {
		return false
	}
	major, majorErr := strconv.Atoi(parts[0])
	minor, minorErr := strconv.Atoi(parts[1])
	patch, patchErr := strconv.Atoi(parts[2])
	return majorErr == nil && minorErr == nil && patchErr == nil && (major == 0 || major == 1 && (minor == 0 || minor == 1 && patch < 106))
}

func qoderCatalogRequest(rpc *catalogRPC, method string, request map[string]any, result any) (string, error) {
	request["type"] = "daemon." + method
	if err := rpc.write(map[string]any{"type": "control_request", "request_id": method, "request": request}); err != nil {
		return "", err
	}
	for {
		select {
		case <-rpc.ctx.Done():
			return "", rpc.ctx.Err()
		case raw, ok := <-rpc.frames:
			if !ok {
				return "", ErrThinkingUnavailable
			}
			var frame struct {
				Type     string `json:"type"`
				Response struct {
					Subtype string          `json:"subtype"`
					ID      string          `json:"request_id"`
					Code    string          `json:"code"`
					Payload json.RawMessage `json:"response"`
				} `json:"response"`
			}
			if json.Unmarshal(raw, &frame) != nil || frame.Type != "control_response" || frame.Response.ID != method {
				continue
			}
			if frame.Response.Subtype != "success" {
				return frame.Response.Code, ErrThinkingUnavailable
			}
			if result == nil {
				return "", nil
			}
			return "", json.Unmarshal(frame.Response.Payload, result)
		}
	}
}

type qoderCatalogModel struct {
	Value                   string   `json:"value"`
	ModelID                 string   `json:"modelId"`
	DisplayName             string   `json:"displayName"`
	Source                  string   `json:"source"`
	Enabled                 *bool    `json:"isEnabled"`
	Efforts                 []string `json:"efforts"`
	DefaultEffort           string   `json:"defaultEffort"`
	SupportsDisabled        bool     `json:"supportsDisabled"`
	AvailableContextWindows []int    `json:"availableContextWindows"`
	DefaultContextWindow    int      `json:"defaultContextWindow"`
}

func parseQoderCatalog(models []qoderCatalogModel, localModels []string) CLIModelCatalog {
	const source = "qoder_daemon_get_models"
	catalog := unknownCatalog(nil)
	seen := map[string]bool{}
	disabled := map[string]bool{}
	for _, model := range models {
		if model.Enabled != nil && !*model.Enabled {
			disabled[model.ModelID], disabled[model.Value] = true, true
			continue
		}
		id := model.ModelID
		if id == "" {
			id = model.Value
		}
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		option := CLIModelOption{ID: id, Thinking: ModelThinking{Status: "unknown", State: "unknown", Source: source}}
		// Native names remain selectable and compatible with existing templates.
		if model.Source != "custom" && model.DisplayName != "" {
			option.ID = model.DisplayName
		}
		for _, alias := range []string{id, model.Value} {
			if alias != "" && alias != option.ID && !slices.Contains(option.Aliases, alias) {
				option.Aliases = append(option.Aliases, alias)
			}
		}
		if model.Efforts != nil || model.SupportsDisabled {
			levels := make([]string, 0, len(model.Efforts)+1)
			for _, level := range []string{"none", "minimal", "low", "medium", "high", "xhigh", "max"} {
				if level == "none" && model.SupportsDisabled || level != "none" && slices.Contains(model.Efforts, level) {
					levels = append(levels, level)
				}
			}
			option.Thinking = ThinkingFromLevels("effort", levels, model.DefaultEffort)
			option.Thinking.Source = source
			if len(levels) == 0 && len(model.Efforts) > 0 {
				option.Thinking.Status, option.Thinking.State = "unknown", "unknown"
			}
		}
		if model.AvailableContextWindows != nil {
			windows := append([]int{}, model.AvailableContextWindows...)
			windows = slices.DeleteFunc(windows, func(tokens int) bool { return tokens <= 0 || tokens > MaxModelContextWindow })
			slices.Sort(windows)
			windows = slices.Compact(windows)
			option.ContextWindow = &ModelContextWindow{Options: windows}
			if slices.Contains(windows, model.DefaultContextWindow) {
				option.ContextWindow.DefaultTokens = model.DefaultContextWindow
			}
		}
		catalog.Options = append(catalog.Options, option)
	}
	// Neither a disabled native model nor the other edition's BYOK can become selectable here.
	return appendCatalogNames(catalog, slices.DeleteFunc(slices.Clone(localModels), func(id string) bool { return disabled[id] }))
}
