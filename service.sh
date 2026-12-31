#!/usr/bin/env bash
# Serve the fireworks to the whole network as a systemd user service.
#
#   ./service.sh install      write the service, enable it at boot and start it
#   ./service.sh disable      stop it, and leave it stopped at boot
#   ./service.sh enable       start it, and start it at boot again
#   ./service.sh status       is it running
#   ./service.sh logs [-f]    its log (-f keeps following it)
#   ./service.sh uninstall    stop, disable and remove the service
#
# It serves site/ from this checkout, on port 1231 unless FIREWORKS_PORT says otherwise at install time.
# A user service runs only while its user is logged in, unless lingering is on:
# `loginctl enable-linger "$USER"`, once.

set -eu

unit=fireworks.service
site=$(cd "$(dirname "$0")" && pwd)/site
port=${FIREWORKS_PORT:-1231}
unit_path=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/$unit

case ${1:-} in
    install)
        python=$(command -v python3)
        mkdir -p "$(dirname "$unit_path")"
        cat > "$unit_path" <<EOF
[Unit]
Description=Fireworks in a web browser, on port $port

[Service]
ExecStart=$python -m http.server $port --bind 0.0.0.0 --directory $site
Restart=on-failure
RestartSec=5
SyslogIdentifier=fireworks

[Install]
WantedBy=default.target
EOF
        systemctl --user daemon-reload
        systemctl --user enable --now "$unit"
        echo "Serving $site at http://$(hostname):$port/"
        ;;
    enable)  systemctl --user enable --now "$unit" ;;
    disable) systemctl --user disable --now "$unit" ;;
    status)  systemctl --user status --no-pager "$unit" ;;
    logs)    shift; journalctl --user -u "$unit" "$@" ;;
    uninstall)
        systemctl --user disable --now "$unit" 2>/dev/null || true
        rm -f "${unit_path:?}"
        systemctl --user daemon-reload
        ;;
    *)
        sed -n '2,13s/^# \{0,1\}//p' "$0"
        exit 2
        ;;
esac
