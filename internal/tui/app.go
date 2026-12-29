package tui

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/charmbracelet/bubbles/textinput"
	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/lipgloss"
	"github.com/dockpulse/dockpulse/internal/docker"
	"github.com/dockpulse/dockpulse/internal/logs"
	"github.com/dockpulse/dockpulse/internal/processes"
)

type tickMsg time.Time
type logMsg logs.Entry
type servicesMsg struct {
	containers []docker.ContainerInfo
	procs      []processes.ProcessInfo
}

type model struct {
	ctx        context.Context
	docker     *docker.Client
	scanner    *processes.Scanner
	hub        *logs.Hub
	logCh      <-chan logs.Entry
	unsub      func()
	containers []docker.ContainerInfo
	procs      []processes.ProcessInfo
	lines      []logs.Entry
	cursor     int
	focusPane  int // 0: services, 1: logs
	filtering  bool
	filter     textinput.Model
	width      int
	height     int
}

var (
	borderActive   = lipgloss.NewStyle().Border(lipgloss.RoundedBorder()).BorderForeground(lipgloss.Color("#3B82F6")).Padding(0, 1)
	borderInactive = lipgloss.NewStyle().Border(lipgloss.RoundedBorder()).BorderForeground(lipgloss.Color("#232A36")).Padding(0, 1)
	errStyle       = lipgloss.NewStyle().Foreground(lipgloss.Color("#EF4444"))
	warnStyle      = lipgloss.NewStyle().Foreground(lipgloss.Color("#F59E0B"))
	infoStyle      = lipgloss.NewStyle().Foreground(lipgloss.Color("#10B981"))
	dbgStyle       = lipgloss.NewStyle().Foreground(lipgloss.Color("#94A3B8"))
)

func Run(ctx context.Context, d *docker.Client, s *processes.Scanner, hub *logs.Hub) error {
	ch, unsub := hub.Subscribe(256)
	defer unsub()

	ti := textinput.New()
	ti.Placeholder = "filter logs..."
	m := model{
		ctx:     ctx,
		docker:  d,
		scanner: s,
		hub:     hub,
		logCh:   ch,
		unsub:   unsub,
		lines:   hub.History(120),
		filter:  ti,
	}
	_, err := tea.NewProgram(m, tea.WithAltScreen()).Run()
	return err
}

func (m model) Init() tea.Cmd {
	return tea.Batch(m.refreshServices(), m.waitForLog(), m.tick())
}

func (m model) tick() tea.Cmd {
	return tea.Tick(3*time.Second, func(t time.Time) tea.Msg { return tickMsg(t) })
}

func (m model) waitForLog() tea.Cmd {
	return func() tea.Msg {
		entry, ok := <-m.logCh
		if !ok {
			return nil
		}
		return logMsg(entry)
	}
}

func (m model) refreshServices() tea.Cmd {
	return func() tea.Msg {
		ctrs, _ := m.docker.ListContainers(m.ctx)
		procs, _ := m.scanner.Scan(m.ctx)
		return servicesMsg{containers: ctrs, procs: procs}
	}
}

func (m model) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	switch msg := msg.(type) {
	case tea.WindowSizeMsg:
		m.width, m.height = msg.Width, msg.Height
	case tickMsg:
		return m, tea.Batch(m.refreshServices(), m.tick())
	case servicesMsg:
		m.containers, m.procs = msg.containers, msg.procs
	case logMsg:
		m.lines = append(m.lines, logs.Entry(msg))
		if len(m.lines) > 400 {
			m.lines = m.lines[len(m.lines)-400:]
		}
		return m, m.waitForLog()
	case tea.KeyMsg:
		if m.filtering {
			switch msg.String() {
			case "enter", "esc":
				m.filtering = false
				m.filter.Blur()
			default:
				var cmd tea.Cmd
				m.filter, cmd = m.filter.Update(msg)
				return m, cmd
			}
			return m, nil
		}
		switch msg.String() {
		case "q", "ctrl+c":
			return m, tea.Quit
		case "tab":
			m.focusPane = (m.focusPane + 1) % 2
		case "/":
			m.filtering = true
			m.filter.Focus()
		case "up", "k":
			if m.cursor > 0 {
				m.cursor--
			}
		case "down", "j":
			if m.cursor < len(m.containers)-1 {
				m.cursor++
			}
		case "r":
			if m.cursor >= 0 && m.cursor < len(m.containers) {
				id := m.containers[m.cursor].ID
				go func() { _ = m.docker.Restart(m.ctx, id) }()
			}
		}
	}
	return m, nil
}

func (m model) View() string {
	leftW := max(32, m.width/3)
	rightW := max(40, m.width-leftW-6)
	paneH := max(12, m.height-5)

	var left strings.Builder
	left.WriteString("DOCKER CONTAINERS\n\n")
	for i, c := range m.containers {
		prefix := "  "
		if i == m.cursor {
			prefix = "> "
		}
		left.WriteString(fmt.Sprintf("%s%-18s %-8s %4.1f%% %5.0fMB\n", prefix, c.Service, c.State, c.CPUPercent, c.MemoryMB))
	}
	left.WriteString("\nLOCAL PROCESSES\n\n")
	for _, p := range m.procs {
		left.WriteString(fmt.Sprintf("  %-14s pid %-6d %5.0fMB\n", p.Runtime, p.PID, p.MemoryMB))
	}

	var right strings.Builder
	q := strings.ToLower(m.filter.Value())
	right.WriteString("UNIFIED LOG STREAM")
	if q != "" {
		right.WriteString(" [filter: " + q + "]")
	}
	right.WriteString("\n\n")
	maxLines := paneH - 4
	start := max(0, len(m.lines)-maxLines)
	for _, e := range m.lines[start:] {
		if q != "" && !strings.Contains(strings.ToLower(e.Message+" "+e.Service), q) {
			continue
		}
		lvl := infoStyle.Render(fmt.Sprintf("%-5s", e.Level))
		if e.Level == "ERROR" {
			lvl = errStyle.Render(fmt.Sprintf("%-5s", e.Level))
		} else if e.Level == "WARN" {
			lvl = warnStyle.Render(fmt.Sprintf("%-5s", e.Level))
		} else if e.Level == "DEBUG" {
			lvl = dbgStyle.Render(fmt.Sprintf("%-5s", e.Level))
		}
		right.WriteString(fmt.Sprintf("%s %s %s\n", lvl, e.Service, e.Message))
	}

	ls, rs := borderInactive, borderInactive
	if m.focusPane == 0 {
		ls = borderActive
	} else {
		rs = borderActive
	}

	body := lipgloss.JoinHorizontal(
		lipgloss.Top,
		ls.Width(leftW).Height(paneH).Render(left.String()),
		rs.Width(rightW).Height(paneH).Render(right.String()),
	)
	footer := "tab: switch pane   j/k: select   r: restart container   /: filter logs   q: quit"
	if m.filtering {
		footer = m.filter.View()
	}
	return body + "\n" + footer
}
