package logs

import (
	"encoding/json"
	"regexp"
	"strings"
	"time"
)

var (
	reError = regexp.MustCompile(`(?i)\b(FATAL|PANIC|ERROR|ERR|EXCEPTION|TRACEBACK)\b`)
	reWarn  = regexp.MustCompile(`(?i)\b(WARN|WARNING|DEPRECATED|RETRYING|TIMEOUT)\b`)
	reDebug = regexp.MustCompile(`(?i)\b(DEBUG|TRACE)\b`)
	reInfo  = regexp.MustCompile(`(?i)\b(INFO|STARTED|LISTENING|READY|CONNECTED)\b`)
)

// Entry is the canonical structured log schema broadcast to Web UI and TUI clients.
type Entry struct {
	Timestamp  string `json:"timestamp"`
	SourceType string `json:"sourceType"` // "docker" | "process"
	Project    string `json:"project"`
	Service    string `json:"service"`
	Level      string `json:"level"` // "INFO" | "WARN" | "ERROR" | "DEBUG"
	Message    string `json:"message"`
}

// DetectLevel extracts severity from JSON log payloads or falls back to keyword matching.
func DetectLevel(line, fallback string) string {
	trimmed := strings.TrimSpace(line)
	if trimmed == "" {
		return fallback
	}

	if strings.HasPrefix(trimmed, "{") && strings.HasSuffix(trimmed, "}") {
		var payload map[string]any
		if err := json.Unmarshal([]byte(trimmed), &payload); err == nil {
			for _, key := range []string{"level", "severity"} {
				if raw, ok := payload[key].(string); ok {
					switch strings.ToUpper(raw) {
					case "ERROR", "ERR", "FATAL", "PANIC":
						return "ERROR"
					case "WARN", "WARNING":
						return "WARN"
					case "DEBUG", "TRACE":
						return "DEBUG"
					case "INFO":
						return "INFO"
					}
				}
			}
		}
	}

	switch {
	case reError.MatchString(trimmed):
		return "ERROR"
	case reWarn.MatchString(trimmed):
		return "WARN"
	case reDebug.MatchString(trimmed):
		return "DEBUG"
	case reInfo.MatchString(trimmed):
		return "INFO"
	default:
		if fallback != "" {
			return strings.ToUpper(fallback)
		}
		return "INFO"
	}
}

// Normalize builds a structured log entry with RFC3339Nano UTC timestamp.
func Normalize(sourceType, project, service, raw, fallbackLevel string) Entry {
	if project == "" {
		project = "standalone"
	}
	msg := strings.TrimRight(raw, "\r\n")
	return Entry{
		Timestamp:  time.Now().UTC().Format(time.RFC3339Nano),
		SourceType: sourceType,
		Project:    project,
		Service:    service,
		Level:      DetectLevel(msg, fallbackLevel),
		Message:    msg,
	}
}
