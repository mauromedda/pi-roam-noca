"""An explicit test against NOCA's local router. It never runs the functions the model asks for."""

import argparse
import base64
import http.client
import json
import random
import struct
import sys
import zlib

COLORS = {"red": b"\xff\0\0", "green": b"\0\xff\0", "blue": b"\0\0\xff"}
ALIASES = ("noca/planning", "noca/general")
TOOL = {
    "name": "report_color",
    "parameters": {
        "type": "object",
        "properties": {"color": {"type": "string", "enum": list(COLORS)}},
        "required": ["color"],
        "additionalProperties": False,
    },
}


def image(color):
    def chunk(name, data):
        return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))

    header = struct.pack(">IIBBBBB", 256, 256, 8, 2, 0, 0, 0)
    pixels = (b"\0" + COLORS[color] * 256) * 256
    png = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
           + chunk(b"IDAT", zlib.compress(pixels)) + chunk(b"IEND", b""))
    return "data:image/png;base64," + base64.b64encode(png).decode("ascii")


def post(path, body):
    # No key, no proxy from the environment, no HTTP redirect. Never print raw answers.
    conn = http.client.HTTPConnection("127.0.0.1", 8090, timeout=190)
    try:
        conn.request("POST", path, json.dumps(body), {"Content-Type": "application/json"})
        response = conn.getresponse()
        raw = response.read(1048577)
        if response.status != 200:
            hint = " (vision encoder not enabled)" if b"without the vision encoder" in raw.lower() else ""
            raise ProbeError(f"HTTP {response.status}{hint}")
        if len(raw) > 1048576:
            raise ProbeError("answer too large")
        return raw
    finally:
        conn.close()


class ProbeError(Exception):
    pass


def chat(alias, color, text_only):
    content = f"Call report_color exactly once with the color {color}." if text_only else [
        {"type": "text", "text": "Report the solid color in this image using report_color exactly once."},
        {"type": "image_url", "image_url": {"url": image(color)}},
    ]
    raw = post("/v1/chat/completions", {
        "model": alias,
        "messages": [{"role": "user", "content": content}],
        "tools": [{"type": "function", "function": TOOL}],
        "tool_choice": "required",
        "stream": False,
    })
    call, = json.loads(raw)["choices"][0]["message"]["tool_calls"]
    if call["type"] != "function" or not call["id"]:
        raise ProbeError("invalid tool_calls")
    return call["function"]


def responses(alias, color, text_only):
    prompt = f"Call report_color exactly once with the color {color}." if text_only else [
        {"role": "user", "content": [
            {"type": "input_text", "text": "Report the solid color in this image using report_color exactly once."},
            {"type": "input_image", "image_url": image(color)},
        ]},
    ]
    raw = post("/v1/responses", {
        "model": alias, "input": prompt,
        "tools": [{"type": "function", **TOOL}], "tool_choice": "required", "stream": True, "store": False,
    })
    for line in raw.splitlines():
        if not line.startswith(b"data:") or line[5:].strip() == b"[DONE]":
            continue
        event = json.loads(line[5:])
        if event["type"] == "response.completed":
            call, = [item for item in event["response"]["output"] if item["type"] == "function_call"]
            if not call["call_id"]:
                raise ProbeError("missing call_id")
            return call
    raise ProbeError("stream without response.completed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", required=True, action="store_true", help="allow the test inferences")
    parser.add_argument("--text-only", action="store_true", help="Without an image, with a function call")
    parser.add_argument("--responses", action="store_true", help="Responses (SSE) with a function call on noca/general")
    args = parser.parse_args()
    aliases = ("noca/general",) if args.responses else ALIASES
    failed = False
    for alias, color in zip(aliases, random.sample(list(COLORS), len(aliases))):
        try:
            fn = (responses if args.responses else chat)(alias, color, args.text_only)
            if fn["name"] != TOOL["name"] or json.loads(fn["arguments"]) != {"color": color}:
                raise ProbeError("wrong color or function")
            print(f"{alias}: OK")
        except ProbeError as error:
            failed = True
            print(f"{alias}: {error}", file=sys.stderr)
        except (OSError, http.client.HTTPException, LookupError, TypeError, ValueError, RecursionError):
            failed = True
            print(f"{alias}: router unreachable or unexpected answer", file=sys.stderr)
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
