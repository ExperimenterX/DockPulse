package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/dockpulse/dockpulse/internal/chrome"
	"github.com/dockpulse/dockpulse/internal/docker"
	"github.com/dockpulse/dockpulse/internal/logs"
	"github.com/dockpulse/dockpulse/internal/processes"
	"github.com/dockpulse/dockpulse/internal/server"
	"github.com/dockpulse/dockpulse/internal/tui"
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "run" {
		if err := runWrapper(os.Args[2:]); err != nil {
			fmt.Fprintf(os.Stderr, "dockpulse run: %v\n", err)
			os.Exit(1)
		}
		return
	}

	port := flag.Int("port", 8080, "HTTP/WebSocket server port")
	cdpPort := flag.Int("cdp-port", 9222, "Chrome DevTools Protocol debugging port")
	tuiMode := flag.Bool("tui", false, "Launch interactive Bubble Tea terminal UI instead of Web UI")
	logStorage := flag.Bool("log-storage", true, "Persist collected logs to disk")
	logDir := flag.String("log-dir", logs.DefaultStorageDir(), "Directory for persisted log files (auto-created if missing)")
	logFormat := flag.String("log-format", "jsonl", "Persisted log format: jsonl (crash-safe default) | json (atomic snapshot) | text | csv")
	flag.Parse()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	hub := logs.NewHub(1000)
	defer hub.Close()

	if *logStorage {
		store, err := logs.NewFileStorage(logs.StorageConfig{
			Directory: *logDir,
			Format:    *logFormat,
		})
		if err != nil {
			log.Printf("log storage disabled: %v", err)
		} else {
			defer store.Close()
			log.Printf("log storage active: %s (%s)", store.FilePath(), *logFormat)
			ch, unsub := hub.Subscribe(512)
			defer unsub()
			go store.Run(ctx, ch)
		}
	}

	dockerClient := docker.NewClient()
	defer dockerClient.Close()

	if dockerClient.Available(ctx) {
		log.Printf("docker: connected via %s", dockerClient.Host())
		go dockerClient.StreamAllLogs(ctx, hub)
	} else {
		log.Printf("docker: daemon unavailable (%s); running in degraded mode", dockerClient.LastError())
	}

	procScanner := processes.NewScanner(3 * time.Second)
	chromeClient := chrome.NewClient(*cdpPort)
	parkedStore, err := chrome.NewParkedStore("")
	if err != nil {
		log.Printf("parked tabs store disabled: %v", err)
	}

	if *tuiMode {
		if err := tui.Run(ctx, dockerClient, procScanner, hub); err != nil {
			log.Fatalf("tui error: %v", err)
		}
		return
	}

	srv := server.New(server.Config{
		Port:       *port,
		Docker:     dockerClient,
		Processes:  procScanner,
		Chrome:     chromeClient,
		ParkedTabs: parkedStore,
		LogHub:     hub,
	})

	addr := fmt.Sprintf("127.0.0.1:%d", *port)
	log.Printf("DockPulse listening at http://%s", addr)

	if err := srv.Start(ctx); err != nil && err != http.ErrServerClosed {
		log.Fatalf("server error: %v", err)
	}
	log.Printf("DockPulse shutdown complete")
}

// runWrapper implements: dockpulse run --name <label> --port 8080 -- <command...>
func runWrapper(args []string) error {
	fs := flag.NewFlagSet("run", flag.ContinueOnError)
	name := fs.String("name", "local-app", "Service label for ingested logs")
	project := fs.String("project", "local-host", "Project group name")
	daemonPort := fs.Int("daemon-port", 8080, "Port where the DockPulse daemon is listening")

	dashIdx := -1
	for i, arg := range args {
		if arg == "--" {
			dashIdx = i
			break
		}
	}

	var flagArgs, cmdArgs []string
	if dashIdx >= 0 {
		flagArgs = args[:dashIdx]
		cmdArgs = args[dashIdx+1:]
	} else {
		flagArgs = args
	}

	if err := fs.Parse(flagArgs); err != nil {
		return err
	}
	if len(cmdArgs) == 0 {
		cmdArgs = fs.Args()
	}
	if len(cmdArgs) == 0 {
		return fmt.Errorf("usage: dockpulse run --name <label> -- <command> [args...]")
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	cmd := exec.CommandContext(ctx, cmdArgs[0], cmdArgs[1:]...)
	cmd.Stdin = os.Stdin

	stdoutPipe, err := cmd.StdoutPipe()
	if err != nil {
		return fmt.Errorf("stdout pipe: %w", err)
	}
	stderrPipe, err := cmd.StderrPipe()
	if err != nil {
		return fmt.Errorf("stderr pipe: %w", err)
	}

	if err := cmd.Start(); err != nil {
		return fmt.Errorf("start command: %w", err)
	}

	ingestURL := fmt.Sprintf("http://127.0.0.1:%d/api/ingest/logs", *daemonPort)
	httpClient := &http.Client{Timeout: 2 * time.Second}
	lineCh := make(chan logs.Entry, 512)

	var wg sync.WaitGroup
	// Background batch shipper; drops safely if daemon is not running so app stdout never blocks.
	wg.Add(1)
	go func() {
		defer wg.Done()
		ticker := time.NewTicker(150 * time.Millisecond)
		defer ticker.Stop()
		batch := make([]logs.Entry, 0, 32)

		flush := func() {
			if len(batch) == 0 {
				return
			}
			body, err := json.Marshal(batch)
			if err == nil {
				req, err := http.NewRequestWithContext(ctx, http.MethodPost, ingestURL, bytes.NewReader(body))
				if err == nil {
					req.Header.Set("Content-Type", "application/json")
					if resp, err := httpClient.Do(req); err == nil {
						resp.Body.Close()
					}
				}
			}
			batch = batch[:0]
		}

		for {
			select {
			case entry, ok := <-lineCh:
				if !ok {
					flush()
					return
				}
				batch = append(batch, entry)
				if len(batch) >= 32 {
					flush()
				}
			case <-ticker.C:
				flush()
			}
		}
	}()

	var ioWG sync.WaitGroup
	pipeStream := func(r io.Reader, w io.Writer, defaultLevel string) {
		defer ioWG.Done()
		scanner := bufio.NewScanner(r)
		scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
		for scanner.Scan() {
			line := scanner.Text()
			fmt.Fprintln(w, line)

			entry := logs.Normalize("process", *project, *name, line, defaultLevel)
			select {
			case lineCh <- entry:
			default:
			}
		}
	}

	ioWG.Add(2)
	go pipeStream(stdoutPipe, os.Stdout, "INFO")
	go pipeStream(stderrPipe, os.Stderr, "ERROR")

	ioWG.Wait()
	close(lineCh)
	wg.Wait()

	waitErr := cmd.Wait()
	if waitErr != nil && !strings.Contains(waitErr.Error(), "signal") {
		return waitErr
	}
	return nil
}
