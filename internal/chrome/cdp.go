package chrome

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"time"

	"github.com/gorilla/websocket"
	"github.com/shirou/gopsutil/v3/process"
)

type Endpoint struct {
	Browser  string `json:"browser"`  // "chrome" | "edge" | "brave" | "firefox"
	Profile  string `json:"profile"`
	Port     int    `json:"port"`
	Protocol string `json:"protocol"` // "cdp" | "bidi"
}

type TabInfo struct {
	ID       string  `json:"id"`
	Browser  string  `json:"browser"`
	Profile  string  `json:"profile"`
	Port     int     `json:"port"`
	Title    string  `json:"title"`
	URL      string  `json:"url"`
	Type     string  `json:"type"`
	MemoryMB float64 `json:"memoryMB"`
	PID      int32   `json:"pid"`
	CanClose bool    `json:"canClose"`
}

type EndpointStatus struct {
	Endpoint
	Connected bool   `json:"connected"`
	Message   string `json:"message,omitempty"`
}

type Status struct {
	Connected bool             `json:"connected"`
	Port      int              `json:"port"`
	Endpoints []EndpointStatus `json:"endpoints"`
	Tabs      []TabInfo        `json:"tabs"`
	Message   string           `json:"message,omitempty"`
}

type Client struct {
	port      int
	endpoints []Endpoint
	http      *http.Client
}

func NewClient(primaryPort int) *Client {
	if primaryPort <= 0 {
		primaryPort = 9222
	}
	return &Client{
		port: primaryPort,
		endpoints: []Endpoint{
			{Browser: "chrome", Profile: "Work Profile", Port: primaryPort, Protocol: "cdp"},
			{Browser: "chrome", Profile: "Personal Profile", Port: primaryPort + 1, Protocol: "cdp"},
			{Browser: "edge", Profile: "Default", Port: primaryPort + 2, Protocol: "cdp"},
			{Browser: "brave", Profile: "Dev Profile", Port: primaryPort + 3, Protocol: "cdp"},
			{Browser: "firefox", Profile: "Default", Port: primaryPort + 4, Protocol: "bidi"},
		},
		http: &http.Client{Timeout: 1200 * time.Millisecond},
	}
}

// ListTabs probes every configured Chromium CDP endpoint (Chrome profiles, Edge, Brave)
// plus checks Firefox WebDriver BiDi reachability on localhost.
func (c *Client) ListTabs(ctx context.Context) Status {
	status := Status{
		Port:      c.port,
		Endpoints: make([]EndpointStatus, 0, len(c.endpoints)),
		Tabs:      make([]TabInfo, 0),
	}

	for _, ep := range c.endpoints {
		if ep.Protocol == "bidi" {
			reachable := probeTCP(ep.Port)
			epStatus := EndpointStatus{Endpoint: ep, Connected: reachable}
			if reachable {
				status.Connected = true
				epStatus.Message = "Firefox WebDriver BiDi listening; use BiDi session.close or browsingContext.close for tab control."
			}
			status.Endpoints = append(status.Endpoints, epStatus)
			continue
		}

		tabs, err := c.fetchCDPTabs(ctx, ep)
		if err != nil {
			status.Endpoints = append(status.Endpoints, EndpointStatus{
				Endpoint:  ep,
				Connected: false,
				Message:   err.Error(),
			})
			continue
		}
		status.Connected = true
		status.Endpoints = append(status.Endpoints, EndpointStatus{Endpoint: ep, Connected: true})
		status.Tabs = append(status.Tabs, tabs...)
	}

	sort.Slice(status.Tabs, func(i, j int) bool {
		return status.Tabs[i].MemoryMB > status.Tabs[j].MemoryMB
	})
	if !status.Connected {
		status.Message = "Launch Chrome, Edge, or Brave with --remote-debugging-port=<port> (separate port per user profile)."
	}
	return status
}

func (c *Client) fetchCDPTabs(ctx context.Context, ep Endpoint) ([]TabInfo, error) {
	url := fmt.Sprintf("http://127.0.0.1:%d/json/list", ep.Port)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	var raw []struct {
		ID    string `json:"id"`
		Title string `json:"title"`
		URL   string `json:"url"`
		Type  string `json:"type"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&raw); err != nil {
		return nil, err
	}

	rendererMem := browserRendererMemory(ctx, ep.Browser)
	tabs := make([]TabInfo, 0, len(raw))
	idx := 0
	for _, t := range raw {
		if t.Type != "page" {
			continue
		}
		var mem float64
		var pid int32
		if idx < len(rendererMem) {
			mem = rendererMem[idx].memMB
			pid = rendererMem[idx].pid
			idx++
		}
		tabs = append(tabs, TabInfo{
			ID:       t.ID,
			Browser:  ep.Browser,
			Profile:  ep.Profile,
			Port:     ep.Port,
			Title:    t.Title,
			URL:      t.URL,
			Type:     t.Type,
			MemoryMB: mem,
			PID:      pid,
			CanClose: true,
		})
	}
	return tabs, nil
}

func (c *Client) CloseTab(ctx context.Context, targetID string) error {
	return c.CloseTabOnPort(ctx, c.port, targetID)
}

func (c *Client) CloseTabOnPort(ctx context.Context, port int, targetID string) error {
	url := fmt.Sprintf("http://127.0.0.1:%d/json/close/%s", port, targetID)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return fmt.Errorf("cdp returned status %d", resp.StatusCode)
	}
	return nil
}

// CollectGarbageOnPort sends HeapProfiler.collectGarbage over the target's CDP WebSocket
// to release unused V8 memory without closing the tab.
func (c *Client) CollectGarbageOnPort(ctx context.Context, port int, targetID string) error {
	listURL := fmt.Sprintf("http://127.0.0.1:%d/json/list", port)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, listURL, nil)
	if err != nil {
		return err
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	var raw []struct {
		ID                   string `json:"id"`
		WebSocketDebuggerURL string `json:"webSocketDebuggerUrl"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&raw); err != nil {
		return err
	}
	var wsURL string
	for _, t := range raw {
		if t.ID == targetID {
			wsURL = t.WebSocketDebuggerURL
			break
		}
	}
	if wsURL == "" {
		return fmt.Errorf("target %s has no webSocketDebuggerUrl on port %d", targetID, port)
	}

	dialer := websocket.Dialer{HandshakeTimeout: 2 * time.Second}
	conn, _, err := dialer.DialContext(ctx, wsURL, nil)
	if err != nil {
		return err
	}
	defer conn.Close()

	_ = conn.SetWriteDeadline(time.Now().Add(2 * time.Second))
	if err := conn.WriteJSON(map[string]any{
		"id":     1,
		"method": "HeapProfiler.collectGarbage",
	}); err != nil {
		return err
	}
	_ = conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	var ack map[string]any
	if err := conn.ReadJSON(&ack); err != nil {
		return err
	}
	if _, hasErr := ack["error"]; hasErr {
		return fmt.Errorf("cdp gc error: %v", ack["error"])
	}
	return nil
}

// OpenTabOnPort opens a URL in a new tab on a Chromium CDP debugging port.
func (c *Client) OpenTabOnPort(ctx context.Context, port int, rawURL string) error {
	parsed, err := url.Parse(rawURL)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") {
		return fmt.Errorf("only http/https URLs can be reopened")
	}
	endpoint := fmt.Sprintf("http://127.0.0.1:%d/json/new?%s", port, url.QueryEscape(rawURL))
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, endpoint, nil)
	if err != nil {
		return err
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return fmt.Errorf("cdp open returned status %d", resp.StatusCode)
	}
	return nil
}

func probeTCP(port int) bool {
	conn, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", port), 350*time.Millisecond)
	if err != nil {
		return false
	}
	_ = conn.Close()
	return true
}

type procMem struct {
	pid   int32
	memMB float64
}

func browserRendererMemory(ctx context.Context, browser string) []procMem {
	procs, err := process.ProcessesWithContext(ctx)
	if err != nil {
		return nil
	}
	needle := strings.ToLower(browser)
	var out []procMem
	for _, p := range procs {
		name, err := p.NameWithContext(ctx)
		if err != nil {
			continue
		}
		lower := strings.ToLower(name)
		matched := strings.Contains(lower, needle) || (needle == "edge" && strings.Contains(lower, "msedge"))
		if !matched {
			continue
		}
		cmd, _ := p.CmdlineWithContext(ctx)
		if !strings.Contains(cmd, "--type=renderer") {
			continue
		}
		if mem, err := p.MemoryInfoWithContext(ctx); err == nil && mem != nil {
			out = append(out, procMem{
				pid:   p.Pid,
				memMB: float64(mem.RSS) / (1024 * 1024),
			})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].memMB > out[j].memMB })
	return out
}
