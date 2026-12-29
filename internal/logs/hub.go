package logs

import (
	"sort"
	"sync"
)

// RingBuffer stores the most recent N log entries in FIFO order.
type RingBuffer struct {
	capacity int
	items    []Entry
	head     int
	count    int
}

func NewRingBuffer(capacity int) *RingBuffer {
	if capacity <= 0 {
		capacity = 1000
	}
	return &RingBuffer{
		capacity: capacity,
		items:    make([]Entry, capacity),
	}
}

func (rb *RingBuffer) Push(e Entry) {
	idx := (rb.head + rb.count) % rb.capacity
	rb.items[idx] = e
	if rb.count < rb.capacity {
		rb.count++
		return
	}
	rb.head = (rb.head + 1) % rb.capacity
}

func (rb *RingBuffer) Snapshot() []Entry {
	out := make([]Entry, rb.count)
	for i := 0; i < rb.count; i++ {
		out[i] = rb.items[(rb.head+i)%rb.capacity]
	}
	return out
}

func (rb *RingBuffer) Len() int {
	return rb.count
}

// Hub fans in entries from Docker and wrapped local processes, retains per-service
// ring buffers, and fans out non-blocking updates to subscribers.
type Hub struct {
	mu           sync.RWMutex
	perService   map[string]*RingBuffer
	capacity     int
	subscribers  map[uint64]chan Entry
	nextSubID    uint64
	closed       bool
}

func NewHub(perServiceCapacity int) *Hub {
	if perServiceCapacity <= 0 {
		perServiceCapacity = 1000
	}
	return &Hub{
		perService:  make(map[string]*RingBuffer),
		capacity:    perServiceCapacity,
		subscribers: make(map[uint64]chan Entry),
	}
}

func sourceKey(e Entry) string {
	return e.SourceType + ":" + e.Project + ":" + e.Service
}

// Publish stores the entry in its service ring buffer and delivers non-blockingly.
func (h *Hub) Publish(e Entry) {
	h.mu.Lock()
	if h.closed {
		h.mu.Unlock()
		return
	}
	key := sourceKey(e)
	rb, ok := h.perService[key]
	if !ok {
		rb = NewRingBuffer(h.capacity)
		h.perService[key] = rb
	}
	rb.Push(e)

	subs := make([]chan Entry, 0, len(h.subscribers))
	for _, ch := range h.subscribers {
		subs = append(subs, ch)
	}
	h.mu.Unlock()

	for _, ch := range subs {
		select {
		case ch <- e:
		default:
			// Slow consumers drop newest line rather than stalling producers.
		}
	}
}

// Subscribe registers a buffered channel and returns an unsubscribe function.
func (h *Hub) Subscribe(bufferSize int) (<-chan Entry, func()) {
	if bufferSize <= 0 {
		bufferSize = 256
	}
	ch := make(chan Entry, bufferSize)

	h.mu.Lock()
	id := h.nextSubID
	h.nextSubID++
	if h.closed {
		close(ch)
		h.mu.Unlock()
		return ch, func() {}
	}
	h.subscribers[id] = ch
	h.mu.Unlock()

	var once sync.Once
	cancel := func() {
		once.Do(func() {
			h.mu.Lock()
			if existing, ok := h.subscribers[id]; ok {
				delete(h.subscribers, id)
				close(existing)
			}
			h.mu.Unlock()
		})
	}
	return ch, cancel
}

// History returns up to limit recent entries sorted chronologically across services.
func (h *Hub) History(limit int) []Entry {
	h.mu.RLock()
	var merged []Entry
	for _, rb := range h.perService {
		merged = append(merged, rb.Snapshot()...)
	}
	h.mu.RUnlock()

	sort.Slice(merged, func(i, j int) bool {
		return merged[i].Timestamp < merged[j].Timestamp
	})
	if limit > 0 && len(merged) > limit {
		return merged[len(merged)-limit:]
	}
	return merged
}

// Close terminates all active subscriber channels safely.
func (h *Hub) Close() {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed {
		return
	}
	h.closed = true
	for id, ch := range h.subscribers {
		delete(h.subscribers, id)
		close(ch)
	}
}
