#!/usr/bin/env bash

json_file="$(realpath "${1:-./test/ionpulse_seq.json}")"

if (echo > /dev/tcp/localhost/8003) 2> /dev/null; then
	echo "Port 8003 is already in use, stop the process listening on it first"
	exit 4
fi

date > test_server.log
if [ -f "$json_file" ]; then
	echo "Serving file $json_file"
	uv run --directory ./test/ python ./sequence_server.py \
		--file "$json_file" &>> test_server.log &

	# Wait (up to 10 s) until the server accepts connections
	for _ in $(seq 100); do
		(echo > /dev/tcp/localhost/8003) 2> /dev/null && break
		ps -p $! > /dev/null || break
		sleep 0.1
	done
	if ps -p $! > /dev/null; then
		trap "cat test_server.log; if ps -p $! > /dev/null ; then kill $!; fi" 0
		vitest
	else
		cat test_server.log
		exit 2
	fi
else
	echo "Sequence file $json_file not found"
	exit 3
fi
