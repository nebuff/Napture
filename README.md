# Napture Browser

<div align="center">

**A modern, lightweight, and privacy-focused desktop web browser.**

[![Platform](https://img.shields.io/badge/platform-Linux%20%7C%20Windows%20%7C%20macOS-blue.svg)](https://github.com/nebuff/napture)
[![Node.js](https://img.shields.io/badge/node-%3E%3D18.0.0-brightgreen.svg)](https://nodejs.org/)
[![License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Release](https://github.com/nebuff/Napture/actions/workflows/release.yml/badge.svg)](https://github.com/nebuff/Napture/actions/workflows/release.yml)
[![Tests](https://github.com/nebuff/Napture/actions/workflows/tests.yml/badge.svg)](https://github.com/nebuff/Napture/actions/workflows/tests.yml)

</div>

---

## Overview

**Napture** is a cross-platform web browser built with Electron and Chromium. Designed from the ground up for speed, visual clarity, and customization, Napture offers a responsive interface, built-in tracker protection, flexible theme customization, and an extensible architecture.

---

## Features

- **Modern & Minimalist UI** – Sleek, streamlined interface with customizable omnibar, sidebar widgets, and glassmorphism accents.
- **Built-in Privacy & Content Blocking** – Automatic blocking of third-party tracking scripts, ads, and telemetry requests.
- **Custom Protocol Handlers** – Internal scheme routing for `napture://` (settings, history, downloads, bookmarks) and `ne://` namespaces.
- **End-to-End Encrypted Sync** – Secure synchronization of preferences, bookmarks, and pinned sites.
- **Tab & Session Management** – Multi-tab workspace with session restore, tab previews, and memory-saving hibernation.
- **Cross-Platform Compatibility** – Native packaging support for Linux (AppImage, Deb, Rpm, Flatpak, Snap), Windows (Installer & Portable), and macOS (Apple Silicon & Intel).

## DRM playback (Widevine)

Spotify and other DRM-protected services need a Widevine CDM, which Electron does not ship. When running from source, Napture reuses the CDM installed with Google Chrome, Chromium, Microsoft Edge or Brave; set `NAPTURE_WIDEVINE_CDM_PATH` to the directory containing `manifest.json` to use a different one. Packaged builds use castlabs' Electron for Content Security, which installs and updates the Widevine CDM from Google's component service on first launch (so the first launch needs a network connection). A licensed CDM can still be bundled in `napture/build/widevine` for offline installs; see its README. CDM files are not distributed with Napture. CI packages the ECS runtime on Windows and macOS and smoke-tests the live CDM/EME status; see `.github/workflows/ecs-widevine-smoke.yml`.

---

## Installing

Head over too the [Latest Releases](https://github.com/nebuff/Napture/releases/latest) page! And download for your version!

### Need help figuring out what install?
**Every version is tested and built for all possible editions so we surly have your computer!**

**Mac Versions**

1. Apple Sillicon - napture-x.x.x-arm64-macos.dmg

2. Mac Intel - napture-x.x.x-x64-macos.dmg

**Linux Versions**

1. Fedora, Red Hat - napture-x.x.x-(arch, x86 & aarch64[arm64])-linux.rpm

2. Debian, Ubuntu - napture-x.x.x-(arch, amd64[x86] & arm64)-linux.deb

3. Other, Appimage - napture-x.x.x-(arch, x84 & arm64)-linux.AppImage

4. Portable is avalible

**Windows Versions**

1. Snapdragon, ArmSOC - napture-x.x.x-arm64-windows.exe

2. Intel, AMD, x86 - napture-0.22.4-x64-windows.exe

## License

Distributed under the MIT License. See `LICENSE` for more information.
