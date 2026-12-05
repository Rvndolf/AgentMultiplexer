# Phase 8 — Packaging and Release

**Gate Status**: `NOT STARTED`

---

## 1. Objective
Prepare distributable, local-only desktop installers and release artifacts for macOS, Windows, and Linux (where feasible), complete with application icons, versioning, release notes, installation docs, and first-run onboarding.

## 2. Why This Phase Is Necessary
End users should be able to install and launch AgentDock as a native desktop application without cloning the repository or running Node/Vite dev servers manually.

## 3. Features to Implement
- Electron Forge makers configured and verified:
  - macOS (`.dmg` / `.zip` for `arm64`, plus universal/x64 consideration)
  - Windows (`MakerSquirrel` / `.exe`)
  - Linux (`MakerDeb` / `MakerRpm` / AppImage if feasible)
- Application icons (`.icns`, `.ico`, `.png`) and product metadata.
- Unpacked native binary rules (`node-pty` `pty.node` + `spawn-helper`) verified inside packaged artifacts.
- Semantic version management, `CHANGELOG.md` / release notes, installation guide, and first-run setup flow (verifying `agy` / shell defaults gracefully).
- GitHub release workflow (`.github/workflows/release.yml`) without adding cloud infrastructure or hosted backends.

## 4. Technologies Involved
- `@electron-forge/cli`, `@electron-forge/maker-dmg`, `@electron-forge/maker-zip`, `@electron-forge/maker-squirrel`, `@electron-forge/maker-deb`, `@electron-forge/maker-rpm`, `@electron/fuses`
- GitHub Actions (optional CI build/release)

## 5. Technical Concepts to Understand
- `app.asar` vs. `app.asar.unpacked` for native `.node` addons and executable helpers.
- macOS code signing/notarization considerations vs. unsigned local builds.
- Cross-platform shell/PATH discovery differences when launched from Finder/Dock vs. a login terminal (`PATH` differences on macOS GUI apps!).

## 6. Expected Architecture
- `forge.config.ts` updated with icons, DMG/Squirrel/Linux makers, and `asar.unpack` rules.
- `assets/icons/` for platform icons.
- `src/renderer/src/` first-run onboarding banner/modal when first launched.
- `.github/workflows/release.yml` and `docs/` installation & release notes.

## 7. Files Likely to Change / Be Created
- `forge.config.ts`, `package.json`
- `assets/icons/*`
- `src/main/` (macOS GUI `PATH` resolution helper if needed for `/opt/homebrew/bin/agy`)
- `.github/workflows/release.yml`, `README.md`, `CHANGELOG.md`

## 8. Implementation Sequence
1. Design and add application icons and Forge maker configuration.
2. Verify packaged macOS `PATH` discovery for `agy` and `node-pty` inside `app.asar.unpacked`.
3. Build first-run setup check (default workspace + `agy` detection status).
4. Test `npm run make` artifacts on macOS (and Windows/Linux CI runners).
5. Publish installation instructions, release notes, and GitHub release workflow.

## 9. Testing Requirements
- Packaged `.app` / installer launches cleanly on a fresh `userData` directory.
- Smoke verification of terminal spawning and `agy` detection from the packaged GUI app (launched outside a shell).

## 10. Acceptance Criteria
- Clean macOS build (plus Windows and Linux builds where feasible).
- Icons, versioning, release notes, installation instructions, first-run setup, and GitHub release config present.
- Zero cloud infrastructure or hosted backend added.

## 11. Potential Engineering Challenges
- macOS GUI apps launched from Finder do not inherit `~/.zshrc` `PATH` (e.g., `/opt/homebrew/bin`), so `agy` discovery must check standard Homebrew/system paths or configured `antigravityCliPath`.
- Unsigned macOS `.dmg` Gatekeeper warnings for external users unless Apple Developer signing is configured.

## 12. Dependencies on Previous Phases
- **Phases 1–7**: Packages the verified, tested, and hardened AgentDock application.
