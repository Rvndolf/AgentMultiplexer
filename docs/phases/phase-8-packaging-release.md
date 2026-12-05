# Phase 8 — Packaging and Release

**Status**: `NOT STARTED`

---

## 1. Objective
Package **AgentMultiplexer** as a polished, installable local desktop application for macOS (prioritized), Windows, and Linux (where feasible), verifying `node-pty`, CLI discovery, account configuration, and clean upgrades—without introducing cloud infrastructure.

## 2. Why This Phase Is Necessary
Developers must be able to install and run AgentMultiplexer directly from native desktop packages without manual Vite/Node setup, and packaged GUI apps behave differently from terminal-launched dev builds (notably `PATH` discovery and `app.asar.unpacked` native modules).

## 3. Features to Implement
- Finalize `AgentMultiplexer` application metadata, icons (`.icns`, `.ico`, `.png`), and semantic versioning.
- Configure Electron Forge makers (`MakerZIP` / `MakerDMG` on macOS, `MakerSquirrel` on Windows, `MakerDeb` / `MakerRpm` on Linux as feasible).
- Verify `node-pty` native binary rebuilding and `app.asar.unpacked` permissions (`pty.node`, `spawn-helper`, ConPTY).
- Verify executable discovery (`agy`, `opencode`, `gemini`, `git`, shells) when launched from GUI Finder/Start Menu where login shell `PATH` may not be inherited.
- First-run onboarding flow, installation documentation, release notes (`CHANGELOG.md`), and GitHub release workflow (`.github/workflows/release.yml`).

## 4. Technologies Involved
- `@electron-forge/cli`, `@electron-forge/maker-dmg`, `@electron-forge/maker-zip`, `@electron-forge/maker-squirrel`, `@electron-forge/maker-deb`, `@electron-forge/maker-rpm`, `@electron/fuses`, `@electron/rebuild`
- GitHub Actions release workflow

## 5. Technical Concepts to Understand
- `app.asar` vs. `app.asar.unpacked` for native `.node` addons and executable helpers.
- GUI launch environment vs. interactive shell `PATH` differences on macOS and Windows.
- Windows + macOS cross-platform verification (never claiming support on untested platforms).

## 6. Expected Architecture
- `forge.config.ts` with platform makers, icons, `asar.unpack`, and fuses.
- `assets/icons/` for cross-platform icon assets.
- `src/main/` executable discovery helper checking standard install locations + user-configured paths.
- `.github/workflows/release.yml`, `CHANGELOG.md`, and updated `README.md`.

## 7. Files Likely to Change / Be Created
- `forge.config.ts`, `package.json`, `assets/icons/*`
- `src/main/services/agent/*` (GUI `PATH` discovery hardening)
- `src/renderer/src/` (first-run setup wizard/banner)
- `.github/workflows/release.yml`, `CHANGELOG.md`, `README.md`

## 8. Implementation Sequence (13 Steps)
1. Verify application metadata and **AgentMultiplexer** branding.
2. Configure application icons and assets.
3. Configure platform packaging makers and ASAR unpack rules.
4. Verify `node-pty` compatibility in packaged builds.
5. Verify CLI executable discovery (`agy`, `opencode`, `gemini`, `git`) outside dev terminal.
6. Test terminal functionality in packaged builds.
7. Test each supported agent integration in packaged builds.
8. Test account profile configuration and isolation.
9. Test application shutdown and process cleanup.
10. Test clean installation on fresh `userData`.
11. Test upgrades preserving existing local preferences/workflows.
12. Write installation documentation.
13. Prepare release notes and GitHub release workflow.

## 9. Testing Requirements
- Packaged artifact smoke & workflow verification on macOS `arm64` (and Windows/Linux CI runners before claiming support for those targets).

## 10. Acceptance Criteria
- Verified macOS build (plus Windows/Linux builds tested on their respective platforms).
- Icons, versioning, release notes, install instructions, first-run setup, and GitHub release config complete.
- Zero cloud infrastructure or hosted backend introduced.

## 11. Potential Engineering Challenges
- Developing on one OS (e.g., macOS vs. Windows) requires CI runners or real target machines to test Windows ConPTY / Squirrel installers and macOS DMG / Gatekeeper behavior honestly.
- GUI-launched macOS apps omit Homebrew `/opt/homebrew/bin` from default `PATH` unless resolved explicitly.

## 12. Dependencies on Previous Phases
- **Phases 1–7**: Packages the complete, tested, and hardened AgentMultiplexer application.
