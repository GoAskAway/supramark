#!/usr/bin/env python3
"""Stage the iOS slices of an XCFramework for an npm release."""

import plistlib
import shutil
import sys
from pathlib import Path


def stage_ios_framework(source: Path, destination: Path) -> None:
    with (source / "Info.plist").open("rb") as file:
        metadata = plistlib.load(file)
    entries = metadata.get("AvailableLibraries")
    if not isinstance(entries, list) or any(not isinstance(entry, dict) for entry in entries):
        raise ValueError(f"Invalid AvailableLibraries in {source}")

    expected = {
        "ios-arm64": (None, {"arm64"}),
        "ios-arm64_x86_64-simulator": ("simulator", {"arm64", "x86_64"}),
    }
    ios_entries = [
        entry
        for entry in entries
        if entry.get("SupportedPlatform") == "ios"
        and entry.get("SupportedPlatformVariant") in (None, "simulator")
    ]
    identifiers = {entry.get("LibraryIdentifier") for entry in ios_entries}
    if len(ios_entries) != len(expected) or identifiers != set(expected):
        raise ValueError(f"Expected device and universal simulator slices in {source}")
    for entry in ios_entries:
        identifier = entry["LibraryIdentifier"]
        variant, architectures = expected[identifier]
        if entry.get("SupportedPlatformVariant") != variant or not architectures.issubset(
            entry.get("SupportedArchitectures", [])
        ):
            raise ValueError(f"Invalid iOS slice metadata for {identifier} in {source}")
        if not (source / identifier).is_dir():
            raise ValueError(f"Missing iOS slice {identifier} in {source}")

    destination.mkdir(parents=True, exist_ok=False)
    for entry in ios_entries:
        identifier = entry["LibraryIdentifier"]
        shutil.copytree(source / identifier, destination / identifier, symlinks=True)
    metadata["AvailableLibraries"] = ios_entries
    with (destination / "Info.plist").open("wb") as file:
        plistlib.dump(metadata, file, fmt=plistlib.FMT_XML, sort_keys=False)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: npm-release-ios-framework.py <source> <destination>")
    stage_ios_framework(Path(sys.argv[1]), Path(sys.argv[2]))
