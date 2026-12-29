package docker

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/docker/docker/api/types"
	"github.com/docker/docker/api/types/container"
	"github.com/docker/docker/client"
	"github.com/docker/docker/pkg/stdcopy"
	"github.com/dockpulse/dockpulse/internal/logs"
)

type PortMapping struct {
	HostPort      uint16 `json:"hostPort"`
	ContainerPort uint16 `json:"containerPort"`
	Protocol      string `json:"protocol"`
}

type ContainerInfo struct {
	ID            string            `json:"id"`
	ShortID       string            `json:"shortId"`
	Name          string            `json:"name"`
	Image         string            `json:"image"`
	Project       string            `json:"project"`
	Service       string            `json:"service"`
	State         string            `json:"state"`
	StatusText    string            `json:"statusText"`
	UptimeSeconds int64             `json:"uptimeSeconds"`
	CPUPercent    float64           `json:"cpuPercent"`
	MemoryMB      float64           `json:"memoryMB"`
	MemoryLimitMB float64           `json:"memoryLimitMB"`
	Networks      []string          `json:"networks"`
	Ports         []PortMapping     `json:"ports"`
	Env           map[string]string `json:"env"`
}

type Client struct {
	cli       *client.Client
	host      string
	mu        sync.RWMutex
	lastError string
	streaming map[string]context.CancelFunc
}

func defaultDockerHost() string {
	if runtime.GOOS == "windows" {
		return "npipe:////./pipe/docker_engine"
	}
	return "unix:///var/run/docker.sock"
}

func NewClient() *Client {
	c := &Client{
		host:      defaultDockerHost(),
		streaming: make(map[string]context.CancelFunc),
	}

	cli, err := client.NewClientWithOpts(client.FromEnv, client.WithAPIVersionNegotiation())
	if err != nil {
		cli, err = client.NewClientWithOpts(client.WithHost(c.host), client.WithAPIVersionNegotiation())
	}
	if err != nil {
		c.lastError = err.Error()
		return c
	}
	c.cli = cli
	c.host = cli.DaemonHost()
	return c
}

func (c *Client) Host() string {
	return c.host
}

func (c *Client) LastError() string {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.lastError
}

func (c *Client) setError(err error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if err == nil {
		c.lastError = ""
	} else {
		c.lastError = err.Error()
	}
}

func (c *Client) Available(ctx context.Context) bool {
	if c.cli == nil {
		return false
	}
	pingCtx, cancel := context.WithTimeout(ctx, 1500*time.Millisecond)
	defer cancel()
	_, err := c.cli.Ping(pingCtx)
	c.setError(err)
	return err == nil
}

func (c *Client) ListContainers(ctx context.Context) ([]ContainerInfo, error) {
	if c.cli == nil {
		return nil, fmt.Errorf("docker client unavailable")
	}

	rawList, err := c.cli.ContainerList(ctx, container.ListOptions{All: true})
	if err != nil {
		c.setError(err)
		return nil, err
	}
	c.setError(nil)

	out := make([]ContainerInfo, 0, len(rawList))
	var wg sync.WaitGroup
	var mu sync.Mutex

	for _, ctr := range rawList {
		ctr := ctr
		wg.Add(1)
		go func() {
			defer wg.Done()
			info := ContainerInfo{
				ID:         ctr.ID,
				ShortID:    shortID(ctr.ID),
				Name:       strings.TrimPrefix(firstOr(ctr.Names, ctr.ID), "/"),
				Image:      ctr.Image,
				Project:    ctr.Labels["com.docker.compose.project"],
				Service:    ctr.Labels["com.docker.compose.service"],
				State:      ctr.State,
				StatusText: ctr.Status,
				Env:        make(map[string]string),
			}
			if info.Project == "" {
				info.Project = "standalone"
			}
			if info.Service == "" {
				info.Service = info.Name
			}

			for _, p := range ctr.Ports {
				if p.PublicPort > 0 {
					info.Ports = append(info.Ports, PortMapping{
						HostPort:      p.PublicPort,
						ContainerPort: p.PrivatePort,
						Protocol:      p.Type,
					})
				}
			}
			if ctr.NetworkSettings != nil {
				for netName := range ctr.NetworkSettings.Networks {
					info.Networks = append(info.Networks, netName)
				}
				sort.Strings(info.Networks)
			}

			if insp, err := c.cli.ContainerInspect(ctx, ctr.ID); err == nil {
				if insp.Config != nil {
					for _, kv := range insp.Config.Env {
						if k, v, ok := strings.Cut(kv, "="); ok {
							info.Env[k] = v
						}
					}
				}
				if insp.State != nil && insp.State.Running {
					if startedAt, err := time.Parse(time.RFC3339Nano, insp.State.StartedAt); err == nil {
						info.UptimeSeconds = int64(time.Since(startedAt).Seconds())
					}
				}
			}

			if ctr.State == "running" {
				if cpu, memMB, limitMB, err := c.oneShotStats(ctx, ctr.ID); err == nil {
					info.CPUPercent = cpu
					info.MemoryMB = memMB
					info.MemoryLimitMB = limitMB
				}
			}

			mu.Lock()
			out = append(out, info)
			mu.Unlock()
		}()
	}

	wg.Wait()
	sort.Slice(out, func(i, j int) bool {
		if out[i].Project != out[j].Project {
			return out[i].Project < out[j].Project
		}
		return out[i].Service < out[j].Service
	})
	return out, nil
}

func (c *Client) oneShotStats(ctx context.Context, id string) (float64, float64, float64, error) {
	statsCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	resp, err := c.cli.ContainerStatsOneShot(statsCtx, id)
	if err != nil {
		return 0, 0, 0, err
	}
	defer resp.Body.Close()

	var stats types.StatsJSON
	if err := json.NewDecoder(resp.Body).Decode(&stats); err != nil {
		return 0, 0, 0, err
	}

	cpuDelta := float64(stats.CPUStats.CPUUsage.TotalUsage - stats.PreCPUStats.CPUUsage.TotalUsage)
	sysDelta := float64(stats.CPUStats.SystemUsage - stats.PreCPUStats.SystemUsage)
	cpuPercent := 0.0
	if sysDelta > 0 && cpuDelta > 0 {
		cpus := float64(stats.CPUStats.OnlineCPUs)
		if cpus == 0 {
			cpus = float64(len(stats.CPUStats.CPUUsage.PercpuUsage))
		}
		cpuPercent = (cpuDelta / sysDelta) * cpus * 100.0
	}

	memMB := float64(stats.MemoryStats.Usage) / (1024 * 1024)
	limitMB := float64(stats.MemoryStats.Limit) / (1024 * 1024)
	return cpuPercent, memMB, limitMB, nil
}

func (c *Client) Start(ctx context.Context, id string) error {
	return c.cli.ContainerStart(ctx, id, container.StartOptions{})
}

func (c *Client) Stop(ctx context.Context, id string) error {
	timeout := 10
	return c.cli.ContainerStop(ctx, id, container.StopOptions{Timeout: &timeout})
}

func (c *Client) Restart(ctx context.Context, id string) error {
	timeout := 10
	return c.cli.ContainerRestart(ctx, id, container.StopOptions{Timeout: &timeout})
}

// StreamAllLogs discovers running containers and tails stdout/stderr into the Hub.
func (c *Client) StreamAllLogs(ctx context.Context, hub *logs.Hub) {
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()

	syncStreams := func() {
		list, err := c.cli.ContainerList(ctx, container.ListOptions{All: false})
		if err != nil {
			c.setError(err)
			return
		}
		c.setError(nil)
		active := make(map[string]bool, len(list))
		for _, ctr := range list {
			active[ctr.ID] = true
			c.mu.Lock()
			_, exists := c.streaming[ctr.ID]
			if !exists {
				streamCtx, cancel := context.WithCancel(ctx)
				c.streaming[ctr.ID] = cancel
				project := ctr.Labels["com.docker.compose.project"]
				if project == "" {
					project = "standalone"
				}
				service := ctr.Labels["com.docker.compose.service"]
				if service == "" {
					service = strings.TrimPrefix(firstOr(ctr.Names, ctr.ID), "/")
				}
				go c.streamContainerLogs(streamCtx, ctr.ID, project, service, hub)
			}
			c.mu.Unlock()
		}
		c.mu.Lock()
		for id, cancel := range c.streaming {
			if !active[id] {
				cancel()
				delete(c.streaming, id)
			}
		}
		c.mu.Unlock()
	}

	syncStreams()
	for {
		select {
		case <-ctx.Done():
			c.mu.Lock()
			for id, cancel := range c.streaming {
				cancel()
				delete(c.streaming, id)
			}
			c.mu.Unlock()
			return
		case <-ticker.C:
			syncStreams()
		}
	}
}

func (c *Client) streamContainerLogs(ctx context.Context, id, project, service string, hub *logs.Hub) {
	defer func() {
		c.mu.Lock()
		delete(c.streaming, id)
		c.mu.Unlock()
	}()

	reader, err := c.cli.ContainerLogs(ctx, id, container.LogsOptions{
		ShowStdout: true,
		ShowStderr: true,
		Follow:     true,
		Tail:       "50",
	})
	if err != nil {
		return
	}
	defer reader.Close()

	prOut, pwOut := io.Pipe()
	prErr, pwErr := io.Pipe()

	go func() {
		defer pwOut.Close()
		defer pwErr.Close()
		_, _ = stdcopy.StdCopy(pwOut, pwErr, reader)
	}()

	var wg sync.WaitGroup
	scan := func(r io.Reader, fallback string) {
		defer wg.Done()
		sc := bufio.NewScanner(r)
		sc.Buffer(make([]byte, 0, 64*1024), 1024*1024)
		for sc.Scan() {
			hub.Publish(logs.Normalize("docker", project, service, sc.Text(), fallback))
		}
	}

	wg.Add(2)
	go scan(prOut, "INFO")
	go scan(prErr, "ERROR")
	wg.Wait()
}

func (c *Client) Close() error {
	c.mu.Lock()
	for id, cancel := range c.streaming {
		cancel()
		delete(c.streaming, id)
	}
	c.mu.Unlock()
	if c.cli != nil {
		return c.cli.Close()
	}
	return nil
}

func shortID(id string) string {
	if len(id) > 12 {
		return id[:12]
	}
	return id
}

func firstOr(items []string, fallback string) string {
	if len(items) > 0 {
		return items[0]
	}
	return fallback
}
