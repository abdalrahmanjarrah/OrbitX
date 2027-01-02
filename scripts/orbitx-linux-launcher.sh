#!/bin/sh
# OrbitX Linux AppImage launcher.
#
# The Tauri AppImage does not bundle every GStreamer plugin on all build
# hosts; without the system plugin path WebKit's media/audio pipeline hits a
# NULL element and the WebKitWebProcess aborts (SIGABRT) after the authenticated
# home view mounts audio/video. Point WebKit at the host GStreamer plugins.
#
# Install: place the OrbitX AppImage at ~/.local/lib/orbitx/OrbitX.AppImage,
# copy this file to ~/.local/bin/OrbitX (chmod +x), and point the .desktop
# Exec at ~/.local/bin/OrbitX.
set -eu

GST_PLUGIN_DIR="/usr/lib/x86_64-linux-gnu/gstreamer-1.0"
GST_SCANNER="/usr/lib/x86_64-linux-gnu/gstreamer1.0/gstreamer-1.0/gst-plugin-scanner"

export GST_PLUGIN_PATH="${GST_PLUGIN_DIR}${GST_PLUGIN_PATH:+:${GST_PLUGIN_PATH}}"
export GST_PLUGIN_SYSTEM_PATH="${GST_PLUGIN_DIR}${GST_PLUGIN_SYSTEM_PATH:+:${GST_PLUGIN_SYSTEM_PATH}}"
export GST_REGISTRY="${XDG_CACHE_HOME:-$HOME/.cache}/orbitx-gst-registry.bin"
[ -x "$GST_SCANNER" ] && export GST_PLUGIN_SCANNER="$GST_SCANNER"

exec "$HOME/.local/lib/orbitx/OrbitX.AppImage" "$@"
