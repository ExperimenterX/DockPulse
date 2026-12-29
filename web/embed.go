package web

import "embed"

// Dist embeds the compiled Vite frontend (web/dist) into the single Go binary.
// Run `npm run build` inside web/ (or use build.ps1 / make all) before `go build`.
//
//go:embed all:dist
var Dist embed.FS
