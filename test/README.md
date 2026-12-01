# Test sequences for the library visualiser

This folder contains a mock of the ICON socket.io API used by the visualiser: `trigger_method` for `experiments.get_hardware_description` and `data.get_hardware_instructions`, and an `experiment_<n>` event whenever the sequence file changes.

`ionpulse_seq.json` is a test sequence generated with the `ionpulse_sequence_generator` test script (`test/ionpulse_seq_gen_test.py` in that repository). It is served by default.

## Usage

- `uv sync` to set up the virtual environment.
- `uv run python sequence_server.py` starts the server on port 8003 (`--server-port` to change). Set the visualiser's address to `localhost` and its port to `8003`. Pass `--file <sequence.json>` to serve a different sequence.
