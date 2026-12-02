# Ionpulse Sequence Visualiser

A real-time visualisation tool for pulse sequences created with the Experiment Library, PyCrystal, and the ionpulse sequence generator.

![example CoolDet](images/visualizer-cooldet.png)

## Hosted deployment (ETH Zürich)

If you have access to a DPHYS ETH Zürich account, a maintained deployment is available at [tiqidocs.phys.ethz.ch/visualiser/main/](https://tiqidocs.phys.ethz.ch/visualiser/main/). Specific versions can be accessed by browsing the subfolders at [tiqidocs.phys.ethz.ch/visualiser/](https://tiqidocs.phys.ethz.ch/visualiser/).

## Getting Started

### Local deployment

**Python package**

The visualiser is also available as a Python package that bundles the pre-built frontend. With the `server` extra, it also contains a server that serves a local sequence file to the visualiser over the same socket.io API as ICON. This is the quickest way to inspect a sequence JSON file:

```bash
pip install "ionpulse_sequence_visualiser-<version>-py3-none-any.whl[server]"  # or: uv tool install "<wheel>[server]"
ionpulse-sequence-visualiser --file my_sequence.json --open
```

The visualiser is then available at [http://localhost:8003](http://localhost:8003) and connects to the server it is served from. The sequence is re-rendered whenever the file changes. Run `ionpulse-sequence-visualiser --help` for all options (`--hardware-file`, `--host`, `--port`).

Without the `server` extra, the package has no dependencies and only provides the frontend assets, e.g. to serve them from another Python application:

```python
from ionpulse_sequence_visualiser import get_static_dir

static_dir = get_static_dir()  # pathlib.Path of the directory containing index.html
```

The frontend is a single page app: serve `index.html` for any path that doesn't match a file, so that routes such as `/plot` survive a page reload.

**Docker / Podman**

The fastest way to build and deploy locally the application is to run podman compose:

```bash
# podman and podman-compose must be installed
podman compose up
```

The visualiser will be available at [http://localhost:8080](http://localhost:8080).

**Manual deployment on an nginx server**

- Download the build artifacts from the latest successfull pipeline.
- Copy the build artifacts to `/var/www/html/library-visualiser`. This will put the files into `/var/www/html/library-visualiser/dist/`
- Add a server block to the `http` section of `/etc/nginx/nginx.conf`:

```nginx
server {
    listen 80;
    root /var/www/html/library-visualiser/dist/;
    index index.html;
    server_name library-visualiser.lab;

    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

- Restart nginx: `systemctl restart nginx`
- Configure your router to forward the hostname to the nginx server. For example, on an EdgeRouter:
  ```
  address=/library-visualiser.lab/<server-ip-address>
  ```
  under `Config Tree: service → dns → forwarding (options)`.

## Configuration

The visualiser uses cookies to store the address and port of your Experiment Library instance. Go to the _Configure_ menu entry, fill in the connection details, and click _Connect_. The form will indicate whether the connection succeeded.

### Connection issues

If the visualiser cannot reach your Experiment Library instance, your browser may be blocking the request due to mixed content (e.g. if the visualiser is served over HTTPS but the library does not use SSL).

- **Chrome**: allow "insecure content" in the site settings permissions — see [Google's guide](https://support.google.com/chrome/answer/114662)
- **Firefox**: disable "mixed content" blocking — see [Mozilla's guide](https://support.mozilla.org/en-US/kb/mixed-content-blocking-firefox)

## Usage

The visualiser connects to the Experiment Library using [socket.io](https://socket.io/docs/v3). When the library updates its `hardware/scope_sequence` attribute, the visualiser is notified via the socket and immediately renders the new sequence.

Trigger an update from your Library using `update_zedboard_sequence` in any of your experiments.

The visualiser reads `Hardware/hardware_description` from your Library to determine which RF and TTL channels are active, and automatically shows or hides them accordingly. You can also manage channel visibility manually via the _Channels_ button.

The _Hardware_ tab shows the full hardware description of your setup.

The visualiser is built on [plotly.js](https://plotly.com/javascript/), so you can zoom in and out of sequences interactively.

## Development

You will need Node.js 22 LTS. We recommend installing Node.js via [nvm](https://github.com/nvm-sh/nvm) or [n](https://github.com/tj/n) for a system wide installation.

```bash
# Clone the repository
git clone <repo-url>
cd <repo>

# Install Node.js 22 LTS (recommended via nvm or n)
# https://github.com/nvm-sh/nvm
# https://github.com/tj/n

# Install pnpm (https://pnpm.io/installation), then the dependencies
pnpm install

# Start the development server (auto-rebuilds on changes)
pnpm start
```

To test a production build locally:

```bash
pnpm run build
pnpm run serve
```

A pre-commit hook using `prettier` is installed automatically. If it rejects a commit, run `pnpm run prettier` to fix formatting.

### Tests

A basic test suite verifies that the hardware page and the plot page render correctly:

```bash
pnpm test
```

### Sequence server

The sequence server in [python/ionpulse_sequence_visualiser](python/ionpulse_sequence_visualiser) serves a local sequence file to the visualiser. It implements the parts of the ICON socket.io API the visualiser uses (`trigger_method` for `experiments.get_hardware_description` and `data.get_hardware_instructions`, and an `experiment_<n>` event whenever the sequence file changes). It is useful for local development without a running ICON instance, and is what `pnpm test` runs the tests against. You need [uv](https://docs.astral.sh/uv/); the `dev` dependency group includes the `server` extra, so `uv run` has the server dependencies.

```bash
# Serve the test sequence on port 8003
uv run ionpulse-sequence-visualiser --file test/ionpulse_seq.json
```

Then run `pnpm start` and connect the visualiser to `localhost`, port `8003`. `test/ionpulse_seq.json` is a test sequence generated with the `ionpulse_sequence_generator` test script (`test/ionpulse_seq_gen_test.py` in that repository). To run it via Docker Compose, see [compose.md](compose.md).

`uv run` uses an editable install, which doesn't build the frontend. To have it serve the frontend as well, build it into the package with `pnpm run build:python`.

### Building the Python package

```bash
pnpm install --frozen-lockfile
pnpm run build:python  # builds the frontend into python/ionpulse_sequence_visualiser/static
uv build
```

`uv build` packages everything in the module directory, including the frontend build, and writes the sdist and wheel to `dist/`. It doesn't build the frontend itself, so run `pnpm run build:python` first, or the package won't contain the frontend (or will contain an outdated one). The sdist contains the pre-built frontend rather than the JavaScript sources, so building a wheel from it doesn't require Node.js.

Keep the package version in `pyproject.toml` in sync with the one in `package.json`; `uv version <version>` updates `pyproject.toml`.

## License

The `ionpulse-sequence-visualiser` is available under the MIT license. See [LICENSE](LICENSE).
