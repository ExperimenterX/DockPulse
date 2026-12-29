package logs

import (
	"bufio"
	"context"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

// DefaultStorageDir returns %TEMP%\go\logs on Windows and $TMPDIR/go/logs elsewhere.
func DefaultStorageDir() string {
	return filepath.Join(os.TempDir(), "go", "logs")
}

// PickDirectory opens the native OS folder browser dialog and returns the selected path.
func PickDirectory() (string, error) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		psScript := "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.FolderBrowserDialog; $f.Description = 'Select DockPulse log storage folder'; if ($f.ShowDialog() -eq 'OK') { Write-Output $f.SelectedPath }"
		cmd = exec.Command("powershell", "-NoProfile", "-STA", "-Command", psScript)
	case "darwin":
		cmd = exec.Command("osascript", "-e", "POSIX path of (choose folder with prompt "Select DockPulse log storage folder")")
	default:
		cmd = exec.Command("zenity", "--file-selection", "--directory", "--title=Select DockPulse log storage folder")
	}
	out, err := cmd.Output()
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(string(out)), nil
}

type StorageConfig struct {
	Directory string
	Format    string // "jsonl" (default, crash-safe) | "json" (atomic rename) | "text" | "csv"
}

type FileStorage struct {
	mu       sync.Mutex
	dir      string
	format   string
	filePath string
	file     *os.File
	csvW     *csv.Writer
	jsonArr  []Entry
}

func NewFileStorage(cfg StorageConfig) (*FileStorage, error) {
	dir := strings.TrimSpace(cfg.Directory)
	if dir == "" {
		dir = DefaultStorageDir()
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, fmt.Errorf("create log directory %s: %w", dir, err)
	}

	// Clean up any stale temporary snapshot left behind by an earlier crash.
	if stale, err := filepath.Glob(filepath.Join(dir, "dockpulse-*.json.tmp")); err == nil {
		for _, p := range stale {
			_ = os.Remove(p)
		}
	}

	format := strings.ToLower(strings.TrimSpace(cfg.Format))
	if format == "" {
		format = "jsonl"
	}
	ext := "jsonl"
	switch format {
	case "jsonl":
		ext = "jsonl"
	case "json":
		ext = "json"
	case "text", "log":
		format = "text"
		ext = "log"
	case "csv":
		ext = "csv"
	default:
		return nil, fmt.Errorf("unsupported log format %q (use jsonl, json, text, or csv)", format)
	}

	filename := fmt.Sprintf("dockpulse-%s.%s", time.Now().Format("2006-01-02"), ext)
	fullPath := filepath.Join(dir, filename)

	fs := &FileStorage{
		dir:      dir,
		format:   format,
		filePath: fullPath,
	}

	// JSON mode never holds the live file open for in-place truncation; it swaps atomically via .tmp + rename.
	if format == "json" {
		if existing, err := os.ReadFile(fullPath); err == nil && len(existing) > 0 {
			var parsed []Entry
			if err := json.Unmarshal(existing, &parsed); err == nil {
				fs.jsonArr = parsed
			}
		}
		return fs, nil
	}

	f, err := os.OpenFile(fullPath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
	if err != nil {
		return nil, fmt.Errorf("open log file %s: %w", fullPath, err)
	}
	fs.file = f

	if format == "csv" {
		fs.csvW = csv.NewWriter(f)
		if info, err := f.Stat(); err == nil && info.Size() == 0 {
			_ = fs.csvW.Write([]string{"timestamp", "sourceType", "project", "service", "level", "message"})
			fs.csvW.Flush()
		}
	}
	return fs, nil
}

func (s *FileStorage) FilePath() string {
	return s.filePath
}

func (s *FileStorage) Write(e Entry) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	switch s.format {
	case "json":
		s.jsonArr = append(s.jsonArr, e)
		return s.atomicWriteJSONLocked()
	case "jsonl":
		if s.file == nil {
			return nil
		}
		line, err := json.Marshal(e)
		if err != nil {
			return err
		}
		if _, err := s.file.Write(append(line, '\n')); err != nil {
			return err
		}
		return s.file.Sync()
	case "text":
		if s.file == nil {
			return nil
		}
		line := fmt.Sprintf("%s [%-5s] [%s:%s/%s] %s\n", e.Timestamp, e.Level, e.SourceType, e.Project, e.Service, e.Message)
		_, err := s.file.WriteString(line)
		return err
	case "csv":
		if s.file == nil {
			return nil
		}
		if err := s.csvW.Write([]string{e.Timestamp, e.SourceType, e.Project, e.Service, e.Level, e.Message}); err != nil {
			return err
		}
		s.csvW.Flush()
		return s.csvW.Error()
	default:
		return nil
	}
}

// atomicWriteJSONLocked writes to a sibling .tmp file, fsyncs, closes, then atomically renames.
// If the process crashes mid-write, the previous live .json file remains intact and valid.
func (s *FileStorage) atomicWriteJSONLocked() error {
	tmpPath := s.filePath + ".tmp"
	f, err := os.OpenFile(tmpPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		return err
	}
	enc := json.NewEncoder(f)
	enc.SetIndent("", "  ")
	if err := enc.Encode(s.jsonArr); err != nil {
		_ = f.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if err := f.Sync(); err != nil {
		_ = f.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	return os.Rename(tmpPath, s.filePath)
}

// RecoverJSONL reads all valid log lines from a JSONL file, skipping any single
// incomplete trailing line caused by a crash or sudden power loss.
func RecoverJSONL(path string) ([]Entry, int, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, 0, err
	}
	defer f.Close()

	var entries []Entry
	dropped := 0
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 0, 64*1024), 4*1024*1024)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" {
			continue
		}
		var e Entry
		if err := json.Unmarshal([]byte(line), &e); err != nil {
			dropped++
			continue
		}
		entries = append(entries, e)
	}
	return entries, dropped, sc.Err()
}

func (s *FileStorage) Run(ctx context.Context, ch <-chan Entry) {
	for {
		select {
		case <-ctx.Done():
			return
		case entry, ok := <-ch:
			if !ok {
				return
			}
			_ = s.Write(entry)
		}
	}
}

func (s *FileStorage) Close() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.format == "json" && len(s.jsonArr) > 0 {
		_ = s.atomicWriteJSONLocked()
	}
	if s.file == nil {
		return nil
	}
	if s.csvW != nil {
		s.csvW.Flush()
	}
	_ = s.file.Sync()
	err := s.file.Close()
	s.file = nil
	return err
}
