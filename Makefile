BINARY := dockpulse

.PHONY: all frontend tidy build test clean dev-backend dev-frontend

all: frontend tidy build

frontend:
	cd web && npm install && npm run build

tidy:
	go mod tidy

build:
	CGO_ENABLED=0 go build -ldflags="-s -w" -o $(BINARY) ./cmd/dockpulse

test:
	go test -race -v ./...

dev-backend:
	go run ./cmd/dockpulse --port 8080

dev-frontend:
	cd web && npm run dev

clean:
	rm -rf $(BINARY) $(BINARY).exe web/dist
