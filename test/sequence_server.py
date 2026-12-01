"""Mock of the parts of the ICON socket.io API that the visualiser uses.

- trigger_method "experiments.get_hardware_description": returns the hardware
  description (from --hardware-file, or derived from the sequence header)
- trigger_method "data.get_hardware_instructions": returns the sequence file
  (job_id/index/device_id are ignored, there is only one sequence)
- emits "experiment_<n>" whenever the sequence file changes
"""

import argparse
import asyncio
import json
import logging
import os

import socketio
from aiohttp import web


def read_json(path: str) -> dict | None:
    try:
        with open(path) as f:
            return json.load(f)
    except Exception:
        return None


def default_hardware_description(sequence: dict | None) -> dict:
    channel_index_to_hw = (sequence or {}).get("header", {}).get(
        "channel_idx_to_hw", []
    )
    d = {"RFs": {}}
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


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--file", default="ionpulse_seq.json")
    parser.add_argument("--hardware-file", default="")
    parser.add_argument("--server-port", type=int, default=8003)
    args = parser.parse_args()

    logging.basicConfig(level=logging.INFO)
    if not os.path.isfile(args.file):
        raise SystemExit(f"File {args.file} doesn't exist")

    # Local test server: accept connections from any origin
    sio = socketio.AsyncServer(async_mode="aiohttp", cors_allowed_origins="*")
    app = web.Application()
    sio.attach(app, socketio_path="ws/socket.io")

    def serialized(value: str) -> dict:
        return {"type": "str", "value": value}

    @sio.on("trigger_method")
    async def trigger_method(sid, data):
        access_path = data.get("access_path")
        if access_path == "experiments.get_hardware_description":
            description = args.hardware_file and read_json(args.hardware_file)
            if not description:
                description = default_hardware_description(read_json(args.file))
            return serialized(json.dumps(description))
        if access_path == "data.get_hardware_instructions":
            sequence = read_json(args.file)
            return serialized(json.dumps(sequence) if sequence else "")
        logging.warning("Unknown access path %s", access_path)
        return serialized("")

    async def watch_sequence_file():
        experiment_id = 0
        mtime = os.path.getmtime(args.file)
        while True:
            await asyncio.sleep(0.5)
            try:
                new_mtime = os.path.getmtime(args.file)
            except OSError:
                continue
            if new_mtime == mtime:
                continue
            mtime = new_mtime
            sequence = read_json(args.file)
            if sequence is None:
                logging.warning("Can't parse %s", args.file)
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

    async def start_watcher(app):
        app["watcher"] = asyncio.create_task(watch_sequence_file())

    app.on_startup.append(start_watcher)
    web.run_app(app, port=args.server_port)


if __name__ == "__main__":
    main()
