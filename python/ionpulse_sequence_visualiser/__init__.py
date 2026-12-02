"""Ionpulse sequence visualiser: the pre-built frontend, plus a server that
serves a local sequence file to the web application (requires the
``server`` extra).

Importing this package needs no third-party dependencies, so the frontend
assets can be served by any application::

    from ionpulse_sequence_visualiser import get_static_dir

    static_dir = get_static_dir()  # contains index.html and assets/
"""

from importlib.metadata import PackageNotFoundError, version
from pathlib import Path

__all__ = ["get_static_dir", "__version__"]

_STATIC_DIR = Path(__file__).parent / "static"

try:
    __version__ = version("ionpulse-sequence-visualiser")
except PackageNotFoundError:
    __version__ = "unknown"


def get_static_dir() -> Path:
    """Return the directory containing the pre-built visualiser frontend.

    The directory contains ``index.html`` and the assets it references with
    relative paths. The frontend is a single page app: serve ``index.html``
    for any path that doesn't match a file, so that client side routes such as
    ``/plot`` work when the page is reloaded.

    Raises:
        FileNotFoundError: The package doesn't contain a frontend build, e.g.
            an editable install where ``pnpm run build:python`` wasn't run.
    """
    if not (_STATIC_DIR / "index.html").is_file():
        raise FileNotFoundError(
            f"No frontend build found in {_STATIC_DIR}. In a source checkout, "
            "build it with `pnpm run build:python`."
        )
    return _STATIC_DIR
