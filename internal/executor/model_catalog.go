package executor

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"slices"
	"time"
)

var (
	ErrContextWindowInvalid     = errors.New("cli_context_window_invalid")
	ErrContextWindowUnavailable = errors.New("cli_context_window_unavailable")
	ErrThinkingInvalid          = errors.New("cli_thinking_invalid")
	ErrThinkingUnavailable      = errors.New("cli_thinking_unavailable")
	thinkingToken               = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$`)
)

// ThinkingLevelInput 区分局部更新缺省与显式清空；null 不是合法选择。
type ThinkingLevelInput struct {
	Value   string
	Present bool
}

func (v *ThinkingLevelInput) UnmarshalJSON(raw []byte) error {
	if bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return ErrThinkingInvalid
	}
	var value string
	if err := json.Unmarshal(raw, &value); err != nil {
		return ErrThinkingInvalid
	}
	if value != "" && !thinkingToken.MatchString(value) {
		return ErrThinkingInvalid
	}
	v.Value, v.Present = value, true
	return nil
}

func (v ThinkingLevelInput) MarshalJSON() ([]byte, error) { return json.Marshal(v.Value) }

// ResolveThinkingLevel 不跨 CLI 或模型继承强度，空值仅移除客户端覆盖。
func ResolveThinkingLevel(input ThinkingLevelInput, cli, model, previousCLI, previousModel, previousLevel string) string {
	if input.Present {
		return input.Value
	}
	if cli == previousCLI && model == previousModel {
		return previousLevel
	}
	return ""
}

// Zero follows CLI settings. A positive value is the exact token count passed to Qoder.
const MaxModelContextWindow = 10_000_000

type ContextWindowInput struct {
	Value   int
	Present bool
}

func (v *ContextWindowInput) UnmarshalJSON(raw []byte) error {
	if bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return ErrContextWindowInvalid
	}
	var value int
	if err := json.Unmarshal(raw, &value); err != nil || value < 0 || value > MaxModelContextWindow {
		return ErrContextWindowInvalid
	}
	v.Value, v.Present = value, true
	return nil
}

func (v ContextWindowInput) MarshalJSON() ([]byte, error) { return json.Marshal(v.Value) }

func ResolveContextWindow(input ContextWindowInput, cli, model, previousCLI, previousModel string, previousWindow int) int {
	if input.Present {
		return input.Value
	}
	if cli == previousCLI && model == previousModel {
		return previousWindow
	}
	return 0
}

type ModelContextWindow struct {
	Options       []int `json:"options"`
	DefaultTokens int   `json:"default_tokens,omitempty"`
}

type ThinkingOption struct {
	Value       string `json:"value"`
	Description string `json:"description,omitempty"`
}

type ModelThinking struct {
	Status       string           `json:"status"`
	Kind         string           `json:"kind,omitempty"`
	Parameter    string           `json:"parameter,omitempty"` // CLI 原生控制名，不是模型服务端参数声明
	Levels       []ThinkingOption `json:"levels,omitempty"`
	DefaultLevel string           `json:"default_level,omitempty"`
	Source       string           `json:"source"`
	State        string           `json:"state"`
	UpdatedAt    time.Time        `json:"updated_at,omitempty"`
}

type CLIModelOption struct {
	ID            string              `json:"id"`
	Aliases       []string            `json:"aliases,omitempty"`
	Thinking      ModelThinking       `json:"thinking"`
	ContextWindow *ModelContextWindow `json:"context_window,omitempty"`
}

type CatalogMeta struct {
	State      string    `json:"state"`
	Reason     string    `json:"reason,omitempty"`
	CLIVersion string    `json:"cli_version,omitempty"`
	UpdatedAt  time.Time `json:"updated_at,omitempty"`
}

// CLIModelCatalog 是目录唯一快照；旧 models 字段始终由选项投影。
type CLIModelCatalog struct {
	Options []CLIModelOption `json:"model_options"`
	Meta    CatalogMeta      `json:"catalog_meta"`
}

func (c CLIModelCatalog) Models() []string {
	models := make([]string, 0, len(c.Options))
	for _, option := range c.Options {
		models = append(models, option.ID)
	}
	return models
}

func (c CLIModelCatalog) MarshalJSON() ([]byte, error) {
	type catalog CLIModelCatalog
	return json.Marshal(struct {
		catalog
		Models []string `json:"models"`
	}{catalog(c), c.Models()})
}

func unknownCatalog(models []string) CLIModelCatalog {
	catalog := CLIModelCatalog{Meta: CatalogMeta{State: "unknown"}, Options: []CLIModelOption{}}
	for _, id := range models {
		catalog.Options = append(catalog.Options, CLIModelOption{ID: id, Thinking: ModelThinking{Status: "unknown", Source: "unavailable", State: "unknown"}})
	}
	return catalog
}

func appendCatalogNames(catalog CLIModelCatalog, names []string) CLIModelCatalog {
	seen := make(map[string]bool, len(catalog.Options))
	for _, option := range catalog.Options {
		if option.ID != "" {
			seen[option.ID] = true
		}
		for _, alias := range option.Aliases {
			seen[alias] = true
		}
	}
	for _, name := range names {
		if name == "" || seen[name] {
			continue
		}
		seen[name] = true
		catalog.Options = append(catalog.Options, unknownCatalog([]string{name}).Options[0])
	}
	return catalog
}

func cloneCatalog(c CLIModelCatalog) CLIModelCatalog {
	c.Options = append([]CLIModelOption{}, c.Options...)
	for i := range c.Options {
		c.Options[i].Aliases = append([]string{}, c.Options[i].Aliases...)
		c.Options[i].Thinking.Levels = append([]ThinkingOption{}, c.Options[i].Thinking.Levels...)
		if window := c.Options[i].ContextWindow; window != nil {
			copyWindow := *window
			copyWindow.Options = slices.Clone(window.Options)
			c.Options[i].ContextWindow = &copyWindow
		}
	}
	return c
}

func catalogOption(catalog CLIModelCatalog, cliType, model string) *CLIModelOption {
	if cliType == CLITypeCursor {
		if base, _, err := SplitCLIModelSelector(model); err == nil {
			model = base
		}
	}
	for i := range catalog.Options {
		if catalog.Options[i].ID == model {
			return &catalog.Options[i]
		}
	}
	for i := range catalog.Options {
		if slices.Contains(catalog.Options[i].Aliases, model) {
			return &catalog.Options[i]
		}
	}
	return nil
}

func ValidateThinkingLevel(ctx context.Context, cliType, model, workDir, level string) error {
	return ValidateModelExecutionOptions(ctx, cliType, model, workDir, level, 0)
}

// ValidateModelExecutionOptions queries once when both Qoder overrides are set.
func ValidateModelExecutionOptions(ctx context.Context, cliType, model, workDir, level string, window int) error {
	if level == "" && window == 0 {
		return nil
	}
	explicitModel := model != "" && model != DefaultCLIModel
	if level != "" && (!explicitModel || !thinkingToken.MatchString(level)) {
		return ErrThinkingInvalid
	}
	if window != 0 && (!explicitModel || window < 0 || window > MaxModelContextWindow || (cliType != CLITypeQoder && cliType != CLITypeQoderCN)) {
		return ErrContextWindowInvalid
	}
	catalog := defaultCLIDiscovery.probeCatalog(ctx, cliType, workDir, model)
	option := catalogOption(catalog, cliType, model)
	if level != "" {
		if _, err := validateThinkingOption(option, level); err != nil {
			return err
		}
	}
	if window != 0 {
		if option == nil || option.ContextWindow == nil || catalog.Meta.State != "fresh" {
			return ErrContextWindowUnavailable
		}
		if !slices.Contains(option.ContextWindow.Options, window) {
			return ErrContextWindowInvalid
		}
	}
	return nil
}

// ResolveModelThinking reuses validation when an adapter needs the CLI's native control name.
func ResolveModelThinking(ctx context.Context, cliType, model, workDir, level string) (ModelThinking, error) {
	thinking, _, err := ResolveModelThinkingCatalog(ctx, cliType, model, workDir, level)
	return thinking, err
}

// ResolveModelThinkingCatalog 复用同一次显式校验的目录，例如解析 Antigravity 的同系列档位模型。
func ResolveModelThinkingCatalog(ctx context.Context, cliType, model, workDir, level string) (ModelThinking, CLIModelCatalog, error) {
	if model == DefaultCLIModel || !thinkingToken.MatchString(level) {
		return ModelThinking{}, CLIModelCatalog{}, ErrThinkingInvalid
	}
	catalog := defaultCLIDiscovery.probeCatalog(ctx, cliType, workDir, model)
	thinking, err := validateThinkingOption(catalogOption(catalog, cliType, model), level)
	if err != nil {
		return ModelThinking{}, CLIModelCatalog{}, err
	}
	return thinking, catalog, nil
}

func validateThinkingOption(option *CLIModelOption, level string) (ModelThinking, error) {
	if option == nil || option.Thinking.State != "fresh" {
		return ModelThinking{}, ErrThinkingUnavailable
	}
	thinking := option.Thinking
	if thinking.Status == "unsupported" {
		return ModelThinking{}, ErrThinkingInvalid
	}
	if thinking.Status != "supported" {
		return ModelThinking{}, ErrThinkingUnavailable
	}
	for _, allowed := range thinking.Levels {
		if allowed.Value == level {
			return thinking, nil
		}
	}
	return ModelThinking{}, ErrThinkingInvalid
}
