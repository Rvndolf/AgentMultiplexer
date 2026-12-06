# Phase 8 — Packaging, Release, and Public Presentation

**Status**: `NOT STARTED`

---

## 1. Objective
Prepare **AgentMultiplexer** for public distribution across macOS and Windows (plus Linux where feasible) with verified builds, onboarding, clean repository hygiene, and public documentation.

## 2. Features to Implement
- Production build configuration via Electron Forge makers:
  - **macOS**: `MakerDMG` / `MakerZIP` (`arm64` and `x64` where supported)
  - **Windows**: `MakerSquirrel` / `MakerZIP` (`x64` and `arm64` where supported, verifying ConPTY / `node-pty` native unpacking)
  - **Linux**: `MakerDeb` / `MakerRpm` (supported architectures)
- Native CI release builds using **GitHub Actions** (`macos-latest`, `windows-latest`, `ubuntu-latest`) so native addons (`node-pty`) are compiled and tested on their actual target OS—never claiming cross-platform release support from macOS-only compilation.
- Application branding & icons (`.icns`, `.ico`, `.png`), `ExecutableResolver` PATH discovery, first-launch onboarding, environment/dependency checks, provider & account setup guidance, and error reporting.
- Repository cleanup before publishing: remove internal development-only notes/temporary artifacts while organizing public documentation into **README**, **Installation**, **User Guide**, **Supported Providers**, **Architecture Overview**, **Development Guide**, and **Contribution Guide**.
- Verify zero secrets, credentials, personal configs, or test artifacts exist in git history/tree.
