package server

import (
	"encoding/json"
	"net/http"
	"os"
	"os/user"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/gorilla/websocket"
	"github.com/dockpulse/dockpulse/internal/chrome"
	"github.com/dockpulse/dockpulse/internal/logs"
	"github.com/dockpulse/dockpulse/internal/topology"
)

var upgrader = websocket.Upgrader{
	CheckOrigin: func(r *http.Request) bool { return true },
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func detectHostIdentity() (displayName string, hostname string) {
	hostname, _ = os.Hostname()
	if u, err := user.Current(); err == nil && u != nil {
		if name := strings.TrimSpace(u.Name); name != "" {
			displayName = name
		} else if uname := strings.TrimSpace(u.Username); uname != "" {
			// Strip Windows DOMAIN\ or MACHINE\ prefix if present
			if idx := strings.LastIndexAny(uname, `\/`); idx >= 0 {
				uname = uname[idx+1:]
			}
			displayName = uname
		}
	}
	if displayName == "" {
		if envUser := strings.TrimSpace(os.Getenv("USERNAME")); envUser != "" {
			displayName = envUser
		} else if envUser := strings.TrimSpace(os.Getenv("USER")); envUser != "" {
			displayName = envUser
		}
	}
	return displayName, hostname
}

func (s *Server) handleStatus(w http.ResponseWriter, r *http.Request) {
	dockerOK := s.cfg.Docker.Available(r.Context())
	hostUser, hostName := detectHostIdentity()
	writeJSON(w, http.StatusOK, map[string]any{
		"dockerAvailable": dockerOK,
		"dockerHost":      s.cfg.Docker.Host(),
		"dockerError":     s.cfg.Docker.LastError(),
		"hostUser":        hostUser,
		"hostName":        hostName,
	})
}

func (s *Server) handleListContainers(w http.ResponseWriter, r *http.Request) {
	list, err := s.cfg.Docker.ListContainers(r.Context())
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{
			"available":  false,
			"error":      err.Error(),
			"containers": []any{},
		})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"available":  true,
		"containers": list,
	})
}

func (s *Server) handleContainerAction(action string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id := chi.URLParam(r, "id")
		var err error
		switch action {
		case "start":
			err = s.cfg.Docker.Start(r.Context(), id)
		case "stop":
			err = s.cfg.Docker.Stop(r.Context(), id)
		case "restart":
			err = s.cfg.Docker.Restart(r.Context(), id)
		}
		if err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": action + " ok", "id": id})
	}
}

func (s *Server) handleProcesses(w http.ResponseWriter, r *http.Request) {
	list, err := s.cfg.Processes.Scan(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"processes": list})
}

func (s *Server) handleTopology(w http.ResponseWriter, r *http.Request) {
	containers, _ := s.cfg.Docker.ListContainers(r.Context())
	procs, _ := s.cfg.Processes.Scan(r.Context())
	writeJSON(w, http.StatusOK, topology.Build(containers, procs))
}

func (s *Server) handleChromeTabs(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.cfg.Chrome.ListTabs(r.Context()))
}

func (s *Server) handleCloseChromeTab(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	var err error
	if portStr := r.URL.Query().Get("port"); portStr != "" {
		if port, parseErr := strconv.Atoi(portStr); parseErr == nil && port > 0 && port <= 65535 {
			err = s.cfg.Chrome.CloseTabOnPort(r.Context(), port, id)
		} else {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid port"})
			return
		}
	} else {
		err = s.cfg.Chrome.CloseTab(r.Context(), id)
	}
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"closed": id})
}

func (s *Server) handleCollectGarbageChromeTab(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	port := 9222
	if portStr := r.URL.Query().Get("port"); portStr != "" {
		parsed, err := strconv.Atoi(portStr)
		if err != nil || parsed <= 0 || parsed > 65535 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid port"})
			return
		}
		port = parsed
	}
	if err := s.cfg.Chrome.CollectGarbageOnPort(r.Context(), port, id); err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"trimmed": id, "port": port})
}

func (s *Server) handleOpenChromeTab(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Port int    `json:"port"`
		URL  string `json:"url"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if body.Port <= 0 || body.Port > 65535 {
		body.Port = 9222
	}
	if err := s.cfg.Chrome.OpenTabOnPort(r.Context(), body.Port, body.URL); err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"opened": body.URL, "port": body.Port})
}

func (s *Server) handleListParkedTabs(w http.ResponseWriter, r *http.Request) {
	if s.cfg.ParkedTabs == nil {
		writeJSON(w, http.StatusOK, map[string]any{"tabs": []chrome.ParkedTab{}})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"tabs": s.cfg.ParkedTabs.List()})
}

func (s *Server) handleParkChromeTab(w http.ResponseWriter, r *http.Request) {
	if s.cfg.ParkedTabs == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "parked store unavailable"})
		return
	}
	var tab chrome.ParkedTab
	if err := json.NewDecoder(r.Body).Decode(&tab); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if tab.ID == "" || tab.URL == "" || tab.Port <= 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "id, url, and port are required"})
		return
	}
	if err := s.cfg.ParkedTabs.Add(tab); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	_ = s.cfg.Chrome.CloseTabOnPort(r.Context(), tab.Port, tab.ID)
	writeJSON(w, http.StatusOK, map[string]any{"parked": tab})
}

func (s *Server) handleReopenParkedTab(w http.ResponseWriter, r *http.Request) {
	if s.cfg.ParkedTabs == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "parked store unavailable"})
		return
	}
	id := chi.URLParam(r, "id")
	tab, ok := s.cfg.ParkedTabs.Get(id)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "parked tab not found"})
		return
	}
	if err := s.cfg.Chrome.OpenTabOnPort(r.Context(), tab.Port, tab.URL); err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	_ = s.cfg.ParkedTabs.Remove(id)
	writeJSON(w, http.StatusOK, map[string]any{"reopened": tab})
}

func (s *Server) handleDeleteParkedTab(w http.ResponseWriter, r *http.Request) {
	if s.cfg.ParkedTabs == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "parked store unavailable"})
		return
	}
	id := chi.URLParam(r, "id")
	if err := s.cfg.ParkedTabs.Remove(id); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"deleted": id})
}

func (s *Server) handleIngestLogs(w http.ResponseWriter, r *http.Request) {
	var batch []logs.Entry
	if err := json.NewDecoder(r.Body).Decode(&batch); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	for _, entry := range batch {
		if entry.Timestamp == "" {
			entry.Timestamp = time.Now().UTC().Format(time.RFC3339Nano)
		}
		if entry.Level == "" {
			entry.Level = logs.DetectLevel(entry.Message, "INFO")
		}
		s.cfg.LogHub.Publish(entry)
	}
	writeJSON(w, http.StatusAccepted, map[string]int{"ingested": len(batch)})
}

func (s *Server) handleLogsWS(w http.ResponseWriter, r *http.Request) {
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer conn.Close()

	projectFilter := r.URL.Query().Get("project")
	serviceFilter := r.URL.Query().Get("service")
	levelFilter := strings.ToUpper(r.URL.Query().Get("level"))
	var regexFilter *regexp.Regexp
	if q := r.URL.Query().Get("regex"); q != "" {
		if re, err := regexp.Compile("(?i)" + q); err == nil {
			regexFilter = re
		}
	}

	matches := func(e logs.Entry) bool {
		if projectFilter != "" && projectFilter != "all" && e.Project != projectFilter {
			return false
		}
		if serviceFilter != "" && serviceFilter != "all" && e.Service != serviceFilter {
			return false
		}
		if levelFilter != "" && levelFilter != "ALL" && e.Level != levelFilter {
			return false
		}
		if regexFilter != nil && !regexFilter.MatchString(e.Message) {
			return false
		}
		return true
	}

	// Send ring buffer backlog first
	for _, entry := range s.cfg.LogHub.History(200) {
		if matches(entry) {
			if err := conn.WriteJSON(entry); err != nil {
				return
			}
		}
	}

	ch, unsub := s.cfg.LogHub.Subscribe(256)
	defer unsub()

	for {
		select {
		case <-r.Context().Done():
			return
		case entry, ok := <-ch:
			if !ok {
				return
			}
			if !matches(entry) {
				continue
			}
			_ = conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
			if err := conn.WriteJSON(entry); err != nil {
				return
			}
		}
	}
}
