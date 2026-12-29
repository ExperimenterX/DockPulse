package chrome

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// ParkedTab stores a tab saved from a Chromium browser before closing it to reclaim RAM.
type ParkedTab struct {
	ID            string  `json:"id"`
	Browser       string  `json:"browser"`
	Profile       string  `json:"profile"`
	Port          int     `json:"port"`
	Title         string  `json:"title"`
	URL           string  `json:"url"`
	SavedMemoryMB float64 `json:"savedMemoryMB"`
	ParkedAt      string  `json:"parkedAt"`
}

// ParkedStore persists parked tabs atomically as JSON (write .tmp, fsync, rename).
type ParkedStore struct {
	mu   sync.Mutex
	path string
	tabs []ParkedTab
}

func NewParkedStore(dir string) (*ParkedStore, error) {
	if dir == "" {
		dir = filepath.Join(os.TempDir(), "go", "dockpulse")
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	s := &ParkedStore{
		path: filepath.Join(dir, "parked-tabs.json"),
		tabs: make([]ParkedTab, 0),
	}
	if data, err := os.ReadFile(s.path); err == nil {
		var loaded []ParkedTab
		if json.Unmarshal(data, &loaded) == nil {
			s.tabs = loaded
		}
	}
	return s, nil
}

func (s *ParkedStore) List() []ParkedTab {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]ParkedTab, len(s.tabs))
	copy(out, s.tabs)
	return out
}

func (s *ParkedStore) Add(tab ParkedTab) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if tab.ParkedAt == "" {
		tab.ParkedAt = time.Now().UTC().Format(time.RFC3339)
	}
	for i, existing := range s.tabs {
		if existing.ID == tab.ID && existing.Port == tab.Port {
			s.tabs[i] = tab
			return s.saveLocked()
		}
	}
	s.tabs = append([]ParkedTab{tab}, s.tabs...)
	return s.saveLocked()
}

func (s *ParkedStore) Get(id string) (ParkedTab, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, t := range s.tabs {
		if t.ID == id {
			return t, true
		}
	}
	return ParkedTab{}, false
}

func (s *ParkedStore) Remove(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	next := make([]ParkedTab, 0, len(s.tabs))
	for _, t := range s.tabs {
		if t.ID != id {
			next = append(next, t)
		}
	}
	s.tabs = next
	return s.saveLocked()
}

func (s *ParkedStore) saveLocked() error {
	data, err := json.MarshalIndent(s.tabs, "", "  ")
	if err != nil {
		return err
	}
	tmp := s.path + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		return err
	}
	if _, err := f.Write(data); err != nil {
		_ = f.Close()
		_ = os.Remove(tmp)
		return err
	}
	if err := f.Sync(); err != nil {
		_ = f.Close()
		_ = os.Remove(tmp)
		return err
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return os.Rename(tmp, s.path)
}
