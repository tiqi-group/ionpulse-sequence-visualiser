# Test sequences for the library visualiser

This folder contains a mock server that provides the required endpoints of the experiment library, `/Hardware/description` and `/Hardware/sequence`.

`ionpulse_seq.json` is a test sequence generated with the `ionpulse_sequence_generator` test script (`test/ionpulse_seq_gen_test.py` in that repository). It is served by default.

## Usage

- `uv sync` to set up the virtual environment.
- `uv run python sequence_server.py` fires up a minimal flask server that the Sequence Visualizer can connect to. Pass `--file <sequence.json>` to serve a different sequence.
