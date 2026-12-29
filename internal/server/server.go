package server

import (
	"context"
	"fmt"
	"io/fs"
	"net/http"
	"path"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/dockpulse/dockpulse/internal/chrome"
	"github.com/dockpulse/dockpulse/internal/docker"
	"github.com/dockpulse/dockpulse/internal/logs"
	"github.com/dockpulse/dockpulse/internal/processes"
	"github.com/dockpulse/dockpulse/web"
)

type Config struct {
	Port       int
	Docker     *docker.Client
	Processes  *processes.Scanner
	Chrome     *chrome.Client
	ParkedTabs *chrome.ParkedStore
	LogHub     *logs.Hub
}

type Server struct {
	cfg Config
}

func New(cfg Config) *Server {
	return &Server{cfg: cfg}
}

func (s *Server) Router() http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.Recoverer)
	r.Use(middleware.RealIP)

	r.Get("/api/status", s.handleStatus)
	r.Get("/api/containers", s.handleListContainers)
	r.Post("/api/containers/{id}/start", s.handleContainerAction("start"))
	r.Post("/api/containers/{id}/stop", s.handleContainerAction("stop"))
	r.Post("/api/containers/{id}/restart", s.handleContainerAction("restart"))

	r.Get("/api/processes", s.handleProcesses)
	r.Get("/api/topology", s.handleTopology)

	r.Get("/api/chrome/tabs", s.handleChromeTabs)
	r.Post("/api/chrome/tabs/{id}/close", s.handleCloseChromeTab)
	r.Post("/api/chrome/tabs/{id}/gc", s.handleCollectGarbageChromeTab)
	r.Post("/api/chrome/tabs/open", s.handleOpenChromeTab)
	r.Get("/api/chrome/parked", s.handleListParkedTabs)
	r.Post("/api/chrome/parked", s.handleParkChromeTab)
	r.Post("/api/chrome/parked/{id}/reopen", s.handleReopenParkedTab)
	r.Delete("/api/chrome/parked/{id}", s.handleDeleteParkedTab)

	r.Post("/api/ingest/logs", s.handleIngestLogs)
	r.Get("/ws/logs", s.handleLogsWS)

	distFS, err := fs.Sub(web.Dist, "dist")
	if err == nil {
		fileServer := http.FileServer(http.FS(distFS))
		r.NotFound(func(w http.ResponseWriter, req *http.Request) {
			clean := strings.TrimPrefix(path.Clean(req.URL.Path), "/")
			if f, err := distFS.Open(clean); err == nil {
				_ = f.Close()
				fileServer.ServeHTTP(w, req)
				return
			}
			indexHTML, err := fs.ReadFile(distFS, "index.html")
			if err != nil {
				http.Error(w, "web bundle missing", http.StatusNotFound)
				return
			}
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			_, _ = w.Write(indexHTML)
		})
	}
	return r
}

func (s *Server) Start(ctx context.Context) error {
	httpSrv := &http.Server{
		Addr:              fmt.Sprintf("127.0.0.1:%d", s.cfg.Port),
		Handler:           s.Router(),
		ReadHeaderTimeout: 5 * time.Second,
	}

	errCh := make(chan error, 1)
	go func() {
		errCh <- httpSrv.ListenAndServe()
	}()

	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		return httpSrv.Shutdown(shutdownCtx)
	}
}
