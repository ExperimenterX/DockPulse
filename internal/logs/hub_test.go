package logs

import (
	"fmt"
	"sync"
	"testing"
)

func TestRingBufferEviction(t *testing.T) {
	rb := NewRingBuffer(3)
	for i := 1; i <= 5; i++ {
		rb.Push(Entry{Service: "api", Message: fmt.Sprintf("line-%d", i)})
	}

	got := rb.Snapshot()
	if len(got) != 3 {
		t.Fatalf("expected 3 entries, got %d", len(got))
	}
	want := []string{"line-3", "line-4", "line-5"}
	for i, w := range want {
		if got[i].Message != w {
			t.Errorf("index %d: want %q, got %q", i, w, got[i].Message)
		}
	}
}

func TestDetectLevel(t *testing.T) {
	tests := []struct {
		name     string
		line     string
		fallback string
		want     string
	}{
		{"json error", `{"level":"error","msg":"boom"}`, "INFO", "ERROR"},
		{"json warn", `{"severity":"warning","msg":"slow"}`, "INFO", "WARN"},
		{"plain fatal", "FATAL: port already in use", "INFO", "ERROR"},
		{"plain debug", "DEBUG trace=42", "INFO", "DEBUG"},
		{"fallback", "hello world", "INFO", "INFO"},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := DetectLevel(tc.line, tc.fallback); got != tc.want {
				t.Fatalf("DetectLevel(%q) = %q, want %q", tc.line, got, tc.want)
			}
		})
	}
}

func TestHubConcurrentFanOut(t *testing.T) {
	hub := NewHub(50)
	defer hub.Close()

	ch, unsub := hub.Subscribe(128)
	defer unsub()

	var wg sync.WaitGroup
	for p := 0; p < 4; p++ {
		wg.Add(1)
		go func(producer int) {
			defer wg.Done()
			for i := 0; i < 20; i++ {
				hub.Publish(Normalize("docker", "orchhub", fmt.Sprintf("svc-%d", producer), fmt.Sprintf("msg-%d", i), "INFO"))
			}
		}(p)
	}
	wg.Wait()

	hist := hub.History(200)
	if len(hist) != 80 {
		t.Fatalf("expected 80 buffered entries across 4 services, got %d", len(hist))
	}

	received := 0
	for {
		select {
		case _, ok := <-ch:
			if !ok {
				goto done
			}
			received++
		default:
			goto done
		}
	}
done:
	if received != 80 {
		t.Fatalf("subscriber expected 80 entries, got %d", received)
	}
}
