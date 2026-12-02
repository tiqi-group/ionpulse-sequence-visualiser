import sys

# Top level modules the server needs, provided by the "server" extra
SERVER_DEPENDENCIES = {"aiohttp", "click", "socketio"}


def main() -> None:
    """Console script entry point. Show error in case "server" extra is missing."""
    try:
        from .cli import main as cli_main
    except ModuleNotFoundError as e:
        if (e.name or "").split(".")[0] not in SERVER_DEPENDENCIES:
            raise
        sys.exit(
            f"The server requires the 'server' extra ({e.name} is missing). "
            "Install it with: pip install 'ionpulse-sequence-visualiser[server]'"
        )
    cli_main()


if __name__ == "__main__":
    main()
