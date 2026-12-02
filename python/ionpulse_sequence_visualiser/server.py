"""Serves a local sequence file to the visualiser.

- trigger_method "experiments.get_hardware_description": returns the hardware
  description (from the hardware file, or derived from the sequence header)
- trigger_method "data.get_hardware_instructions": returns the sequence file
  (job_id/index/device_id are ignored, there is only one sequence)
- emits "experiment_<n>" whenever the sequence file changes

Additionally serves the pre-built visualiser frontend, if available.
"""

import asyncio
import json
import logging
import os
from pathlib import Path
from typing import Any

import socketio
from aiohttp import web

from . import _STATIC_DIR

logger = logging.getLogger(__name__)


def read_json(path: str | os.PathLike | None) -> dict | None:
    if not path:
        return None
    try:
        with open(path) as f:
            return json.load(f)
    except Exception:
        return None


def default_hardware_description(sequence: dict | None) -> dict:
    channel_index_to_hw = (sequence or {}).get("header", {}).get(
        "channel_idx_to_hw", []
    )
    d: dict[str, Any] = {"RFs": {}}
    rf_idx = 0
    analog_idx = 0
    for hw_ch in channel_index_to_hw:
        if hw_ch["hardware"] == "DIOHardware":
            d["TTLs"] = {
                f"TTL{i}": {
                    "name": hw_ch.get("name", f"TTL {i:02d}"),
                    "hw_channels": [hw_ch],
                    "sub_channel": {"idx": i, "type": "output"},
                }
                for i in range(32)
            }
            d["PMTs"] = {
                f"PMT{i}": {
                    "name": hw_ch.get("name", f"PMT {i:02d}"),
                    "hw_channels": [hw_ch],
                    "sub_channel": {"idx": i, "type": "input_gate"},
                }
                for i in range(8)
            }
        elif hw_ch["hardware"] in ("QuenchHardware", "DDSHardware"):
            prefix = "Quench RF" if hw_ch["hardware"] == "QuenchHardware" else "DDS"
            d["RFs"][f"RF{rf_idx}"] = {
                "name": hw_ch.get("name", f"{prefix} {rf_idx:02d}"),
                "type": "single pass",
                "central_frequency": 100,
                "order": 1,
                "hw_channels": [hw_ch],
            }
            rf_idx += 1
        elif hw_ch["hardware"] == "Readout":
            d["Readouts"] = {"Readout0": {"name": "Readout 0", "hw_channels": [hw_ch]}}
        elif hw_ch["hardware"] == "FastinoHardware":
            d.setdefault("RTDs", {})[f"Fastino{analog_idx}"] = {
                "name": hw_ch.get("name", f"Waveform {analog_idx:02d}"),
                "hw_channels": [hw_ch],
            }
            analog_idx += 1
        elif hw_ch["hardware"] in ("DDSADCHardware", "QuenchADCHardware"):
            pass
        else:
            raise KeyError(f"Unrecognized hardware type '{hw_ch['hardware']}'")
    return d


def quench_device_id(sequence: dict | None) -> str:
    for hw_ch in (sequence or {}).get("header", {}).get("channel_idx_to_hw", []):
        if hw_ch["hardware"] == "QuenchHardware":
            return hw_ch["device"]
    return ""


def frontend_available(static_dir: Path = _STATIC_DIR) -> bool:
    return (static_dir / "index.html").is_file()


def add_frontend_routes(app: web.Application, static_dir: Path) -> None:
    """Serve the single page app: existing files as they are, every other path
    falls back to index.html so that client side routes (/plot, ...) work."""
    static_dir = static_dir.resolve()
    index = static_dir / "index.html"

    async def handler(request: web.Request) -> web.FileResponse:
        path = (static_dir / request.match_info["path"]).resolve()
        if path.is_relative_to(static_dir) and path.is_file():
            return web.FileResponse(path)
        return web.FileResponse(index)

    app.router.add_get("/{path:.*}", handler)


def create_app(
    sequence_file: str | os.PathLike,
    hardware_file: str | os.PathLike | None = None,
    static_dir: Path | None = _STATIC_DIR,
) -> web.Application:
    # Local test server: accept connections from any origin
    sio = socketio.AsyncServer(async_mode="aiohttp", cors_allowed_origins="*")
    app = web.Application()
    sio.attach(app, socketio_path="ws/socket.io")

    def serialized(value: str) -> dict:
        return {"type": "str", "value": value}

    @sio.on("trigger_method")
    async def trigger_method(sid: str, data: dict) -> dict:
        access_path = data.get("access_path")
        if access_path == "experiments.get_hardware_description":
            description = read_json(hardware_file)
            if not description:
                description = default_hardware_description(read_json(sequence_file))
            return serialized(json.dumps(description))
        if access_path == "data.get_hardware_instructions":
            sequence = read_json(sequence_file)
            return serialized(json.dumps(sequence) if sequence else "")
        logger.warning("Unknown access path %s", access_path)
        return serialized("")

    async def watch_sequence_file() -> None:
        experiment_id = 0
        mtime = os.path.getmtime(sequence_file)
        while True:
            await asyncio.sleep(0.5)
            try:
                new_mtime = os.path.getmtime(sequence_file)
            except OSError:
                continue
            if new_mtime == mtime:
                continue
            mtime = new_mtime
            sequence = read_json(sequence_file)
            if sequence is None:
                logger.warning("Can't parse %s", sequence_file)
                continue
            experiment_id += 1
            await sio.emit(
                f"experiment_{experiment_id}",
                {
                    "device_data": [
                        {
                            "device_id": quench_device_id(sequence),
                            "hardware_instructions": json.dumps(sequence),
                        }
                    ]
                },
            )

    async def start_watcher(app: web.Application) -> None:
        app["watcher"] = asyncio.create_task(watch_sequence_file())

    async def stop_watcher(app: web.Application) -> None:
        app["watcher"].cancel()

    app.on_startup.append(start_watcher)
    app.on_cleanup.append(stop_watcher)

    if static_dir is not None:
        if frontend_available(static_dir):
            add_frontend_routes(app, static_dir)
        else:
            logger.warning(
                "No frontend build found in %s, serving the socket.io API only",
                static_dir,
            )

    return app
