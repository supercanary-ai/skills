#!/usr/bin/env python3
"""Stage local Supercanary HTML and design assets. Never publishes an app."""
import argparse
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import sys
import uuid

HTML = "text/html; charset=utf-8"
TYPES = {".html": HTML, ".htm": HTML, ".png": "image/png", ".jpg": "image/jpeg",
         ".mp4": "video/mp4", ".webm": "video/webm", ".bin": "application/octet-stream", ".mp3": "audio/mpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".json": "application/json",
         **{"." + ext: "font/" + ext for ext in ("ttf", "otf", "woff", "woff2")}}
MAX_REPLY = 16_384


class Failure(Exception):
    """Only fixed messages and HTTP status numbers are safe to display."""


def describe(path):
    mime = TYPES.get(path.suffix.lower())
    if not mime or not path.is_file() or path.is_symlink():
        raise Failure("Expected a regular HTML or supported design asset file.")
    limit = 2097152 if mime == HTML else (20971520 if mime.startswith("video/") else 4194304 if mime == "application/octet-stream" else 1048576)
    with path.open("rb") as file:
        data = file.read(limit + 1)
    if not 0 < len(data) <= limit:
        raise Failure(f"File must contain 1 to {limit} bytes.")
    if mime == HTML:
        try:
            data.decode("utf-8")
        except UnicodeDecodeError:
            raise Failure("HTML must be UTF-8.") from None
        args = {"size": len(data), "sha256": hashlib.sha256(data).hexdigest()}
        return "source", args, data
    if len(path.name) > 200:
        raise Failure("Asset name exceeds 200 characters.")
    return "asset", {"size": len(data), "name": path.name, "content_type": mime}, data


def request(method, path, data, headers, expected):
    # No redirects, environment proxy discovery, cookies or automatic PUT retries.
    conn = http.client.HTTPSConnection("spcry.com", timeout=60)
    try:
        conn.request(method, path, body=data, headers=headers)
        response = conn.getresponse()
        if response.status != expected:
            raise Failure(f"{method} failed (HTTP {response.status}). No automatic retry.")
        raw = response.read(MAX_REPLY + 1)
        if len(raw) > MAX_REPLY:
            raise Failure("Oversized response.")
        result = json.loads(raw)
        if not isinstance(result, dict):
            raise Failure("Invalid response.")
        return result
    finally:
        conn.close()


def prepare(kind, args, token):
    payload = {"jsonrpc": "2.0", "id": 1, "method": "tools/call",
               "params": {"name": f"prepare_tool_{kind}_upload", "arguments": args}}
    response = request("POST", "/mcp", json.dumps(payload).encode(),
                       {"Content-Type": "application/json", "Authorization": "Bearer " + token,
                        "Accept": "application/json, text/event-stream"}, 200)
    result = response.get("result")
    if (response.get("jsonrpc") != "2.0" or response.get("id") != 1 or
            not isinstance(result, dict) or result.get("isError") is not False):
        raise Failure("Preparation failed. Check connection, direct upload availability and quota.")
    return result.get("structuredContent")


def put(kind, args, data, ticket):
    key = "source_upload_id" if kind == "source" else "asset_id"
    mime = args.get("content_type", HTML)
    headers = {"Content-Type": mime}
    if not isinstance(ticket, dict):
        raise Failure("Expected an MCP preparation result.")
    url = ticket.get("upload_url")
    identifier = ticket.get(key)
    if (not isinstance(url, str) or
            not re.fullmatch(r"https://spcry[.]com/api/" + kind + r"-uploads/[A-Za-z0-9_-]{43}", url)
            or ticket.get("method") != "PUT" or ticket.get("headers") != headers
            or ticket.get("size") != len(data) or not isinstance(identifier, str)
            or str(uuid.UUID(identifier)) != identifier
            or (kind == "source" and ticket.get("sha256") != args["sha256"])):
        raise Failure("Ticket does not match the file or Supercanary endpoint.")
    reply = request("PUT", url[len("https://spcry.com"):], data, headers, 201)
    check = "sha256" if kind == "source" else "content_type"
    if (reply.get(key) != identifier or reply.get("size") != len(data)
            or reply.get(check) != args[check]):
        raise Failure("Upload acknowledgement did not match. Check before retrying.")
    return {key: identifier, "size": len(data), check: args[check]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--describe", action="store_true", help="print preparation arguments offline")
    modes.add_argument("--ticket-stdin", action="store_true", help="read one prepared ticket JSON from stdin")
    parser.add_argument("--collaboration-id", help="scope preparation to an accepted MCP collaboration UUID")
    parser.add_argument("files", nargs="+", type=Path)
    options = parser.parse_args()
    token = os.environ.get("SUPERCANARY_MCP_ACCESS_TOKEN")
    ticket = None
    collaboration_id = options.collaboration_id
    if collaboration_id is not None:
        if options.ticket_stdin:
            raise Failure("--collaboration-id cannot be combined with --ticket-stdin.")
        try:
            parsed_id = str(uuid.UUID(collaboration_id))
        except ValueError:
            raise Failure("--collaboration-id must be a canonical UUID.") from None
        if parsed_id != collaboration_id:
            raise Failure("--collaboration-id must be a canonical UUID.")
    if options.ticket_stdin:
        if len(options.files) != 1:
            raise Failure("A ticket is for one file only.")
        raw = sys.stdin.buffer.read(MAX_REPLY + 1)
        if len(raw) > MAX_REPLY:
            raise Failure("Ticket too large.")
        ticket = json.loads(raw)
    elif not options.describe and not re.fullmatch(r"spcry_mcp_[A-Za-z0-9_-]{43}", token or ""):
        raise Failure("No client authentication. Use --describe and --ticket-stdin with connected MCP.")
    for index, path in enumerate(options.files, start=1):
        kind, args, data = describe(path)
        if collaboration_id is not None:
            args = {**args, "collaboration_id": collaboration_id}
        if options.describe:
            output = {"name": f"prepare_tool_{kind}_upload", "arguments": args}
        else:
            if not options.ticket_stdin:
                ticket = prepare(kind, args, token)
            output = put(kind, args, data, ticket)
        print(json.dumps({"file": index, **output}), flush=True)


if __name__ == "__main__":
    try:
        main()
    except Failure as error:
        sys.exit(str(error))
    except (OSError, http.client.HTTPException, ValueError, RecursionError):
        sys.exit("File, connection or response error. Check the result before retrying.")
