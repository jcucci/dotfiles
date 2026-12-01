# Auto-trust directories under ~/projects/ for Antigravity CLI sessions via
# session-only --settings (never mutates ~/.gemini/antigravity-cli/settings.json).
agy() {
    local arg has_settings=0
    for arg in "$@"; do
        case "$arg" in
            --settings|--settings=*) has_settings=1; break ;;
        esac
    done

    local is_subcmd=0
    case "$1" in
        acp|agent|agents|changelog|conversations|help|install|mcp|mic-serve|models|plugin|plugins|remote-control|update)
            is_subcmd=1 ;;
    esac

    local real_pwd="${PWD:A}"
    local real_projects="${HOME:A}/projects"
    if (( !has_settings && !is_subcmd )) && [[ "$PWD/" == "$HOME/projects/"* || "$real_pwd/" == "$real_projects/"* ]]; then
        local esc_pwd="${PWD//\\/\\\\}"
        esc_pwd="${esc_pwd//\"/\\\"}"
        local trust="[\"$esc_pwd\"]"
        if [[ "$real_pwd" != "$PWD" ]]; then
            local esc_real="${real_pwd//\\/\\\\}"
            esc_real="${esc_real//\"/\\\"}"
            trust="[\"$esc_pwd\",\"$esc_real\"]"
        fi
        command agy --settings "{\"trustedWorkspaces\":$trust}" "$@"
    else
        command agy "$@"
    fi
}
