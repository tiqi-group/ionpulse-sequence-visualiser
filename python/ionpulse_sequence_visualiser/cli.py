import logging
import os
import webbrowser

import click
from aiohttp import web

from . import _STATIC_DIR
from .server import create_app, frontend_available


@click.command(
    help="Serve the ionpulse sequence visualiser for a local sequence file."
)
@click.option(
    "--file",
    "sequence_file",
    required=True,
    type=click.Path(exists=True, dir_okay=False),
    help="Sequence JSON file to serve, watched for changes.",
)
@click.option(
    "--hardware-file",
    default="",
    # Not required to exist: falls back to the description derived from the
    # sequence header whenever the file can't be read
    type=click.Path(dir_okay=False),
    help="Hardware description JSON file. Derived from the sequence header "
    "if not given or not readable.",
)
@click.option(
    "--host",
    default="localhost",
    show_default=True,
    help="Interface to listen on, 0.0.0.0 for all.",
)
@click.option(
    "--port",
    "--server-port",
    type=click.IntRange(0, 65535),
    default=8003,
    show_default=True,
    help="Port to listen on.",
)
@click.option(
    "--open",
    "open_browser",
    is_flag=True,
    help="Open the visualiser in a web browser.",
)
@click.version_option(package_name="ionpulse-sequence-visualiser")
def main(
    sequence_file: str,
    hardware_file: str,
    host: str,
    port: int,
    open_browser: bool,
) -> None:
    logging.basicConfig(level=logging.INFO)

    app = create_app(sequence_file, hardware_file, _STATIC_DIR)

    serve_frontend = frontend_available(_STATIC_DIR)
    browser_host = "localhost" if host in ("0.0.0.0", "::") else host
    url = f"http://{browser_host}:{port}/"

    async def on_startup(app: web.Application) -> None:
        logging.info("Serving %s", os.path.abspath(sequence_file))
        if serve_frontend:
            logging.info("Visualiser available at %s", url)
            if open_browser:
                webbrowser.open(url)

    app.on_startup.append(on_startup)
    web.run_app(app, host=host, port=port, print=None)


if __name__ == "__main__":
    main()
