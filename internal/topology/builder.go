package topology

import (
	"fmt"
	"regexp"
	"strings"

	"github.com/dockpulse/dockpulse/internal/docker"
	"github.com/dockpulse/dockpulse/internal/processes"
)

type Node struct {
	ID       string         `json:"id"`
	Type     string         `json:"type"`
	ParentID string         `json:"parentId,omitempty"`
	Data     map[string]any `json:"data"`
}

type Edge struct {
	ID     string `json:"id"`
	Source string `json:"source"`
	Target string `json:"target"`
	Label  string `json:"label"`
	Kind   string `json:"kind"` // "env" | "network"
	EnvKey string `json:"envKey,omitempty"`
}

type Graph struct {
	Nodes []Node `json:"nodes"`
	Edges []Edge `json:"edges"`
}

var reHostPort = regexp.MustCompile(`(?:([a-z][a-z0-9+.-]*)://(?:[^@/\s]+@)?)?([a-zA-Z0-9_-]+):(\d{2,5})`)

func Build(containers []docker.ContainerInfo, procs []processes.ProcessInfo) Graph {
	graph := Graph{Nodes: []Node{}, Edges: []Edge{}}

	byName := make(map[string]docker.ContainerInfo)
	projects := make(map[string]int)

	for _, c := range containers {
		byName[strings.ToLower(c.Service)] = c
		byName[strings.ToLower(c.Name)] = c
		if c.Project != "" && c.Project != "standalone" {
			projects[c.Project]++
		}
	}

	// Emit Compose project cluster nodes
	for proj, count := range projects {
		graph.Nodes = append(graph.Nodes, Node{
			ID:   "cluster:" + proj,
			Type: "groupNode",
			Data: map[string]any{
				"label":    proj,
				"kind":     "cluster",
				"subtitle": fmt.Sprintf("%d services", count),
			},
		})
	}

	// Emit Docker container nodes
	for _, c := range containers {
		parent := ""
		if c.Project != "" && c.Project != "standalone" {
			parent = "cluster:" + c.Project
		}
		graph.Nodes = append(graph.Nodes, Node{
			ID:       "docker:" + c.ID,
			Type:     "serviceNode",
			ParentID: parent,
			Data: map[string]any{
				"label":      c.Service,
				"kind":       "docker",
				"project":    c.Project,
				"state":      c.State,
				"image":      c.Image,
				"cpuPercent": c.CPUPercent,
				"memoryMB":   c.MemoryMB,
				"ports":      c.Ports,
				"networks":   c.Networks,
			},
		})
	}

	// Infer high-signal env-var dependency edges
	seenEdges := make(map[string]bool)
	connectedPairs := make(map[string]bool)

	for _, src := range containers {
		for k, v := range src.Env {
			matches := reHostPort.FindAllStringSubmatch(v, -1)
			for _, m := range matches {
				proto := strings.ToLower(m[1])
				host := strings.ToLower(m[2])
				port := m[3]

				target, ok := byName[host]
				if !ok || target.ID == src.ID {
					continue
				}
				key := src.ID + "->" + target.ID + ":" + port
				if seenEdges[key] {
					continue
				}
				seenEdges[key] = true
				connectedPairs[src.ID+"|"+target.ID] = true
				connectedPairs[target.ID+"|"+src.ID] = true

				label := "tcp:" + port
				if proto != "" {
					label = proto + ":" + port
				}
				graph.Edges = append(graph.Edges, Edge{
					ID:     fmt.Sprintf("env-%s-%s-%s", src.ShortID, target.ShortID, port),
					Source: "docker:" + src.ID,
					Target: "docker:" + target.ID,
					Label:  label,
					Kind:   "env",
					EnvKey: k,
				})
			}
		}
	}

	// Link remaining containers sharing a Compose bridge network
	for i := 0; i < len(containers); i++ {
		for j := i + 1; j < len(containers); j++ {
			a, b := containers[i], containers[j]
			if connectedPairs[a.ID+"|"+b.ID] || a.Project != b.Project || a.Project == "standalone" {
				continue
			}
			for _, netA := range a.Networks {
				if netA == "bridge" {
					continue
				}
				for _, netB := range b.Networks {
					if netA == netB {
						graph.Edges = append(graph.Edges, Edge{
							ID:     fmt.Sprintf("net-%s-%s", a.ShortID, b.ShortID),
							Source: "docker:" + a.ID,
							Target: "docker:" + b.ID,
							Label:  netA,
							Kind:   "network",
						})
					}
				}
			}
		}
	}

	// Attach bare-metal host processes
	for _, p := range procs {
		graph.Nodes = append(graph.Nodes, Node{
			ID:   fmt.Sprintf("proc:%d", p.PID),
			Type: "serviceNode",
			Data: map[string]any{
				"label":      p.Name,
				"kind":       "process",
				"project":    "local-host",
				"runtime":    p.Runtime,
				"pid":        p.PID,
				"cpuPercent": p.CPUPercent,
				"memoryMB":   p.MemoryMB,
				"ports":      p.Ports,
			},
		})
	}

	return graph
}
