package processes

import (
	"context"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	psnet "github.com/shirou/gopsutil/v3/net"
	"github.com/shirou/gopsutil/v3/process"
)

type ProcessInfo struct {
	PID        int32   `json:"pid"`
	Name       string  `json:"name"`
	Runtime    string  `json:"runtime"`
	Command    string  `json:"command"`
	CPUPercent float64 `json:"cpuPercent"`
	MemoryMB   float64 `json:"memoryMB"`
	Ports      []int   `json:"ports"`
	Wrapped    bool    `json:"wrapped"`
}

type Scanner struct {
	interval time.Duration
	mu       sync.RWMutex
	cache    []ProcessInfo
}

func NewScanner(interval time.Duration) *Scanner {
	return &Scanner{interval: interval}
}

func matchRuntime(name, cmdline string) (string, bool) {
	lowerName := strings.ToLower(strings.TrimSuffix(filepath.Base(name), ".exe"))
	lowerCmd := strings.ToLower(cmdline)

	switch {
	case strings.Contains(lowerCmd, "uvicorn"):
		return "uvicorn", true
	case strings.Contains(lowerCmd, "next dev") || strings.Contains(lowerCmd, "next/dist/bin/next"):
		return "next", true
	case lowerName == "python" || lowerName == "python3":
		return "python", true
	case lowerName == "node":
		return "node", true
	case lowerName == "go":
		return "go", true
	case lowerName == "java":
		return "java", true
	default:
		return "", false
	}
}

func sanitizeCommand(cmd string) string {
	// Redact inline tokens/secrets commonly passed as flags.
	parts := strings.Fields(cmd)
	for i := 0; i < len(parts); i++ {
		lower := strings.ToLower(parts[i])
		if strings.Contains(lower, "token=") || strings.Contains(lower, "password=") || strings.Contains(lower, "secret=") {
			if k, _, ok := strings.Cut(parts[i], "="); ok {
				parts[i] = k + "=<redacted>"
			}
		}
	}
	return strings.Join(parts, " ")
}

func (s *Scanner) Scan(ctx context.Context) ([]ProcessInfo, error) {
	portMap := make(map[int32][]int)
	if conns, err := psnet.ConnectionsWithContext(ctx, "tcp"); err == nil {
		for _, conn := range conns {
			if conn.Status == "LISTEN" && conn.Pid > 0 && conn.Laddr.Port > 0 {
				portMap[conn.Pid] = append(portMap[conn.Pid], int(conn.Laddr.Port))
			}
		}
	}

	procs, err := process.ProcessesWithContext(ctx)
	if err != nil {
		return nil, err
	}

	results := make([]ProcessInfo, 0, 16)
	for _, p := range procs {
		name, err := p.NameWithContext(ctx)
		if err != nil {
			continue
		}
		cmdline, _ := p.CmdlineWithContext(ctx)
		rt, ok := matchRuntime(name, cmdline)
		if !ok {
			continue
		}

		cpu, _ := p.CPUPercentWithContext(ctx)
		var memMB float64
		if mem, err := p.MemoryInfoWithContext(ctx); err == nil && mem != nil {
			memMB = float64(mem.RSS) / (1024 * 1024)
		}

		ports := portMap[p.Pid]
		sort.Ints(ports)

		results = append(results, ProcessInfo{
			PID:        p.Pid,
			Name:       name,
			Runtime:    rt,
			Command:    sanitizeCommand(cmdline),
			CPUPercent: cpu,
			MemoryMB:   memMB,
			Ports:      uniqueInts(ports),
		})
	}

	sort.Slice(results, func(i, j int) bool {
		return results[i].MemoryMB > results[j].MemoryMB
	})

	s.mu.Lock()
	s.cache = results
	s.mu.Unlock()
	return results, nil
}

func uniqueInts(in []int) []int {
	if len(in) == 0 {
		return []int{}
	}
	out := []int{in[0]}
	for _, v := range in[1:] {
		if v != out[len(out)-1] {
			out = append(out, v)
		}
	}
	return out
}
