# Napture Browser

<div align="center">

**A modern, lightweight, and privacy-focused desktop web browser.**

[![Platform](https://img.shields.io/badge/platform-Linux%20%7C%20Windows%20%7C%20macOS-blue.svg)](https://github.com/nebuff/napture)
[![Node.js](https://img.shields.io/badge/node-%3E%3D18.0.0-brightgreen.svg)](https://nodejs.org/)
[![License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Release](https://github.com/nebuff/Napture/actions/workflows/release.yml/badge.svg)](https://github.com/nebuff/Napture/actions/workflows/release.yml)
[![Tests](https://github.com/nebuff/Napture/actions/workflows/tests.yml/badge.svg)](https://github.com/nebuff/Napture/actions/workflows/tests.yml)
[![Translations](https://github.com/nebuff/Napture/actions/workflows/translations.yml/badge.svg)](https://github.com/nebuff/Napture/actions/workflows/translations.yml)

</div>

---

## Overview

**Napture** is a cross-platform web browser built with Electron and Chromium. Designed from the ground up for speed, visual clarity, and customization, Napture offers a responsive interface, built-in tracker protection, flexible theme customization, and an extensible architecture.

---

## Features

- **Modern & Minimalist UI** – Sleek, streamlined interface with customizable omnibar, sidebar widgets, and glassmorphism accents.
- **Built-in Privacy & Content Blocking** – Automatic blocking of third-party tracking scripts, ads, and telemetry requests.
- **Tab & Session Management** – Multi-tab workspace with session restore, tab previews, and memory-saving hibernation.
- **Cross-Platform Compatibility** – Native packaging support for Linux (AppImage, Deb, Rpm, Flatpak, Snap), Windows (Installer & Portable), and macOS (Apple Silicon & Intel).
- **Built-in Media Downloads** – Download YouTube audio (MP3) and video (MP4) in several qualities from the link bar's three-dot menu (Download Media › Audio › MP3 or Video › MP4). The downloader is powered by [yt-dlp](https://github.com/yt-dlp/yt-dlp) and FFmpeg, both bundled at build time by `npm run fetch:media-tools` into `napture/bin` (shipped as `resources/bin`), so no system install is needed.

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
