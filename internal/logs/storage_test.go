package logs

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestAtomicJSONSnapshotRemainsValid(t *testing.T) {
	dir := t.TempDir()
	store, err := NewFileStorage(StorageConfig{Directory: dir, Format: "json"})
	if err != nil {
		t.Fatalf("NewFileStorage: %v", err)
	}
	defer store.Close()

	if err := store.Write(Normalize("docker", "orchhub", "kafka", "ready", "INFO")); err != nil {
		t.Fatalf("Write 1: %v", err)
	}
	if err := store.Write(Normalize("process", "local-host", "api", "listening", "INFO")); err != nil {
		t.Fatalf("Write 2: %v", err)
	}

	raw, err := os.ReadFile(store.FilePath())
	if err != nil {
		t.Fatalf("ReadFile: %v", err)
	}
	var got []Entry
	if err := json.Unmarshal(raw, &got); err != nil {
		t.Fatalf("invalid JSON after writes: %v", err)
	}
	if len(got) != 2 {
		t.Fatalf("expected 2 entries, got %d", len(got))
	}
	if _, err := os.Stat(store.FilePath() + ".tmp"); !os.IsNotExist(err) {
		t.Fatalf("expected .tmp file to be renamed away")
	}
}

func TestRecoverJSONLSkipsCorruptTail(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "dockpulse-crash.jsonl")
	valid := `{"timestamp":"2026-12-28T10:00:00Z","sourceType":"docker","project":"orchhub","service":"kafka","level":"INFO","message":"ok"}`
	corrupt := `{"timestamp":"2026-12-28T10:00:01Z","service":"api","mess`
	if err := os.WriteFile(p, []byte(valid+"\n"+corrupt+"\n"), 0o644); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}

	entries, dropped, err := RecoverJSONL(p)
	if err != nil {
		t.Fatalf("RecoverJSONL: %v", err)
	}
	if len(entries) != 1 || dropped != 1 {
		t.Fatalf("expected 1 valid and 1 dropped, got %d valid and %d dropped", len(entries), dropped)
	}
}
