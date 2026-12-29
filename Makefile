.PHONY: help dev dev-app app desktop run install deps frontend check \
	build build-app \
	build\:all build-all build\:windows build-windows build\:macos build-macos build\:mac build-mac build\:mac\:dmg build-mac-dmg \
	build\:deb build-deb build\:rpm build-rpm build\:appimage build-appimage \
	build\:android build-android build\:android\:apk build-android-apk build\:android\:aab build-android-aab build\:ios build-ios \
	tidy bindings update-assets update-asset reset\:sqlite reset-sqlite db\:reset reset-db \
	migrate migrate\:up migrate-up migrate\:down migrate-down migrate\:reset migrate-reset reset\:migration reset-migration migrate\:force migrate-force \
	env\:update env-update clean

WAILS ?= wails3
BUN ?= bun
APP_NAME ?= koda-term
BIN_DIR ?= bin
INSTALL_SCOPE ?= user
ANDROID_ARCH ?= arm64
ANDROID_FAT ?= 0
ENV_FILE ?= .env
GH_SECRET_NAME ?= ENV_FILE
GH_REPO ?=

ifeq ($(shell uname -s),Darwin)
DB_DIR ?= $(HOME)/Library/Application Support/cloud.kodahq.term
else
DB_DIR ?= $(HOME)/.config/cloud.kodahq.term
endif
DB_FILE ?= $(DB_DIR)/koda-term.db

# Default target
all: help

help:
	@echo "Available commands:"
	@echo "  make dev                 - Run desktop app with live reload (wails3 dev)"
	@echo "  make install             - Install frontend dependencies (bun install)"
	@echo "  make check               - Type-check frontend and vet Go backend"
	@echo "  make build               - Build desktop application (wails3 build)"
	@echo "  make build:all           - Build desktop app for all OS (Windows, macOS, Linux deb/rpm)"
	@echo "  make build:windows       - Build desktop app for Windows (per-user NSIS installer)"
	@echo "  make build:macos         - Build desktop app for macOS (universal binary)"
	@echo "  make build:mac:dmg       - Build desktop app for macOS (DMG installer)"
	@echo "  make build:deb           - Build desktop app for Linux (.deb package)"
	@echo "  make build:rpm           - Build desktop app for Linux (.rpm package)"
	@echo "  make build:appimage      - Build desktop app for Linux (AppImage)"
	@echo "  make build:android       - Build mobile app for Android (APK & AAB)"
	@echo "  make build:android:apk   - Build mobile app for Android (APK, set ANDROID_FAT=1 for universal)"
	@echo "  make build:android:aab   - Build mobile app for Android (AAB, set ANDROID_FAT=1 for universal)"
	@echo "  make build:ios           - Build mobile app for iOS (.app bundle)"
	@echo "  make tidy                - Run go mod tidy"
	@echo "  make bindings            - Generate Go-TypeScript bindings (wails3 task common:generate:bindings)"
	@echo "  make update-assets       - Update build assets from build/config.yml"
	@echo "  make migrate:up          - Run SQLite database migrations (up)"
	@echo "  make migrate:down        - Rollback SQLite database migrations (STEPS=1)"
	@echo "  make migrate:reset       - Reset SQLite database migrations (down all -> up)"
	@echo "  make migrate:force       - Force SQLite migration version (VERSION=2026122701)"
	@echo "  make reset:sqlite        - Reset local SQLite database file"
	@echo "  make env:update          - Update GitHub secret $(GH_SECRET_NAME) from $(ENV_FILE) via gh CLI"
	@echo "  make clean               - Remove temporary build files"

## Development
install deps:
	@cd frontend && $(BUN) install

dev-app:
	@echo "Starting desktop application with Wails..."
	@WEBKIT_DISABLE_DMABUF_RENDERER=1 GDK_BACKEND=x11 XCURSOR_THEME=Adwaita XCURSOR_SIZE=24 $(WAILS) dev

dev: dev-app
app: dev-app
desktop: dev-app
run: dev-app

frontend:
	@cd frontend && $(BUN) run build

check:
	@cd frontend && $(BUN) x tsc --noEmit
	@go vet ./...

## Build
build-app:
	@echo "Building desktop app with Wails..."
	@$(WAILS) build

build: build-app

build-all: build\:all
build\:all:
	@echo "Building desktop app for all platforms..."
	@$(MAKE) build:windows
	@$(MAKE) build:macos
	@$(MAKE) build:deb
	@$(MAKE) build:rpm
	@echo "All builds completed! Artifacts saved in builds/"

build-windows: build\:windows
build\:windows:
	@echo "Building desktop app for Windows (per-user NSIS installer)..."
	@mkdir -p builds/windows
	@$(WAILS) task windows:package GOOS=windows ARCH=amd64 INSTALL_SCOPE=$(INSTALL_SCOPE)
	@cp -r $(BIN_DIR)/* builds/windows/ 2>/dev/null || true
	@echo "Windows build saved to builds/windows/"

build-macos: build\:macos
build\:macos:
	@echo "Building desktop app for macOS (universal)..."
	@mkdir -p builds/macos
	@$(WAILS) task darwin:package:universal
	@cp -r $(BIN_DIR)/* builds/macos/ 2>/dev/null || true
	@echo "macOS build saved to builds/macos/"

build-mac: build\:macos
build\:mac: build\:macos

build-mac-dmg: build\:mac\:dmg
build\:mac\:dmg:
	@echo "Building macOS DMG package..."
	@$(WAILS) task darwin:package:dmg

build-deb: build\:deb
build\:deb:
	@echo "Building desktop app for Linux (deb package)..."
	@mkdir -p builds/linux
	@if [ "$$(uname -s)" = "Linux" ]; then \
		$(WAILS) task linux:create:deb && \
		cp -f $(BIN_DIR)/*.deb builds/linux/ && \
		echo "Linux .deb package created in builds/linux/"; \
	else \
		echo "Note: Wails requires a Linux host to build Linux packages."; \
	fi

build-rpm: build\:rpm
build\:rpm:
	@echo "Building desktop app for Linux (rpm package)..."
	@mkdir -p builds/linux
	@if [ "$$(uname -s)" = "Linux" ]; then \
		$(WAILS) task linux:create:rpm && \
		cp -f $(BIN_DIR)/*.rpm builds/linux/ && \
		echo "Linux .rpm package created in builds/linux/"; \
	else \
		echo "Note: Wails requires a Linux host to build Linux packages."; \
	fi

build-appimage: build\:appimage
build\:appimage:
	@echo "Building desktop app for Linux (AppImage)..."
	@mkdir -p builds/linux
	@if [ "$$(uname -s)" = "Linux" ]; then \
		$(WAILS) task linux:create:appimage && \
		cp -f $(BIN_DIR)/*.AppImage builds/linux/ 2>/dev/null || true; \
		echo "Linux AppImage created in builds/linux/"; \
	else \
		echo "Note: Wails requires a Linux host to build Linux packages."; \
	fi

build-android: build\:android
build\:android:
	@echo "Building mobile app for Android (APK & AAB)..."
	@$(MAKE) build:android:apk ANDROID_ARCH=$(ANDROID_ARCH) ANDROID_FAT=$(ANDROID_FAT)
	@$(MAKE) build:android:aab ANDROID_ARCH=$(ANDROID_ARCH) ANDROID_FAT=$(ANDROID_FAT)
	@echo "Android APK & AAB builds saved to builds/android/"

build-android-apk: build\:android\:apk
build\:android\:apk:
	@echo "Building mobile app for Android (APK)..."
	@mkdir -p builds/android
	@if [ -f build/android/Taskfile.yml ]; then \
		if [ "$(ANDROID_FAT)" = "1" ]; then \
			$(WAILS) task android:package:fat; \
		else \
			$(WAILS) task android:package ARCH=$(ANDROID_ARCH); \
		fi && \
		cp -f $(BIN_DIR)/*.apk builds/android/ 2>/dev/null || true; \
		echo "Android APK build saved to builds/android/"; \
	else \
		echo "Note: Android build scaffolding (build/android/Taskfile.yml) is not initialized yet."; \
		exit 1; \
	fi

build-android-aab: build\:android\:aab
build\:android\:aab:
	@echo "Building mobile app for Android (AAB)..."
	@mkdir -p builds/android
	@if [ -f build/android/Taskfile.yml ]; then \
		if [ "$(ANDROID_FAT)" = "1" ]; then \
			$(WAILS) task android:bundle:fat; \
		else \
			$(WAILS) task android:bundle ARCH=$(ANDROID_ARCH); \
		fi && \
		cp -f $(BIN_DIR)/*.aab builds/android/ 2>/dev/null || true; \
		echo "Android AAB build saved to builds/android/"; \
	else \
		echo "Note: Android build scaffolding (build/android/Taskfile.yml) is not initialized yet."; \
		exit 1; \
	fi

build-ios: build\:ios
build\:ios:
	@echo "Building mobile app for iOS (.app bundle)..."
	@mkdir -p builds/ios
	@if [ "$$(uname -s)" != "Darwin" ]; then \
		echo "Note: Wails requires a macOS host with Xcode to build iOS packages."; \
	elif [ -f build/ios/Taskfile.yml ]; then \
		$(WAILS) task ios:package && \
		cp -r $(BIN_DIR)/*.app $(BIN_DIR)/*.ipa builds/ios/ 2>/dev/null || true; \
		echo "iOS build saved to builds/ios/"; \
	else \
		echo "Note: iOS build scaffolding (build/ios/Taskfile.yml) is not initialized yet."; \
		exit 1; \
	fi

## Code Generation & Tooling
tidy:
	@echo "Tidying Go dependencies..."
	@go mod tidy

bindings:
	@echo "==> Generating Wails bindings..."
	@$(WAILS) task common:generate:bindings

update-assets:
	@echo "==> Updating build assets from build/config.yml..."
	@$(WAILS) task common:update:build-assets

update-asset: update-assets

## Utilities
STEPS ?= 1

migrate: migrate\:up
migrate-up: migrate\:up
migrate\:up:
	@echo "==> Running SQLite database migrations (UP)..."
	@go run ./cmd/migrate up

migrate-down: migrate\:down
migrate\:down:
	@echo "==> Rolling back SQLite database migrations (steps=$(STEPS))..."
	@go run ./cmd/migrate -steps=$(STEPS) down

migrate-reset: migrate\:reset
reset-migration: migrate\:reset
reset\:migration: migrate\:reset
migrate\:reset:
	@echo "==> Resetting SQLite database migrations (DOWN all -> UP)..."
	@go run ./cmd/migrate reset

migrate-force: migrate\:force
migrate\:force:
	@if [ -z "$(VERSION)" ]; then echo "Usage: make migrate:force VERSION=<version>"; exit 1; fi
	@echo "==> Forcing SQLite migration version to $(VERSION)..."
	@go run ./cmd/migrate -version=$(VERSION) force

reset\:sqlite:
	@echo "==> Resetting local SQLite database..."
	@rm -f "$(DB_FILE)" "$(DB_FILE)-wal" "$(DB_FILE)-shm"
	@echo "==> SQLite database reset complete."

reset-sqlite: reset\:sqlite
db\:reset: reset\:sqlite
reset-db: reset\:sqlite

env-update: env\:update
env\:update:
	@command -v gh >/dev/null 2>&1 || { echo "Error: gh CLI is not installed."; exit 1; }
	@if [ ! -f "$(ENV_FILE)" ]; then \
		echo "Error: $(ENV_FILE) not found."; \
		exit 1; \
	fi
	@if [ ! -s "$(ENV_FILE)" ]; then \
		echo "Error: $(ENV_FILE) is empty."; \
		exit 1; \
	fi
	@echo "==> Updating GitHub secret $(GH_SECRET_NAME) from $(ENV_FILE)..."
	@if [ -n "$(GH_REPO)" ]; then \
		gh secret set "$(GH_SECRET_NAME)" --repo "$(GH_REPO)" < "$(ENV_FILE)"; \
	else \
		gh secret set "$(GH_SECRET_NAME)" < "$(ENV_FILE)"; \
	fi
	@echo "==> Done."

## Cleanup
clean:
	@echo "Cleaning temporary files..."
	@rm -rf $(BIN_DIR) builds *.syso frontend/dist build/linux/appimage/build
