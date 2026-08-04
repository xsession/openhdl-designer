#!/usr/bin/env python3
"""Create a dependency-free VSIX from the already-built OpenHDL extension.

This mirrors the VS Code vsce package layout closely enough for offline builds:
extension.vsixmanifest, [Content_Types].xml, and runtime files below extension/.
Use official `vsce package` when registry access is available.
"""
from __future__ import annotations

import argparse
import json
import mimetypes
import os
import sys
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from xml.sax.saxutils import escape, quoteattr


def xml_text(value: object) -> str:
    return escape(str(value), {"'": "&apos;", '"': "&quot;"})


def load_manifest(root: Path) -> dict:
    path = root / "package.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    for field in ("name", "displayName", "publisher", "version", "engines", "main"):
        if field not in data:
            raise ValueError(f"package.json is missing required field: {field}")
    return data


def runtime_files(root: Path) -> list[tuple[Path, str]]:
    required = [
        root / "package.json",
        root / "README.md",
        root / "CHANGELOG.md",
        root / "LICENSE",
    ]
    for path in required:
        if not path.is_file():
            raise FileNotFoundError(path)

    files: list[tuple[Path, str]] = [
        (root / "package.json", "extension/package.json"),
        (root / "README.md", "extension/readme.md"),
        (root / "CHANGELOG.md", "extension/changelog.md"),
        (root / "LICENSE", "extension/LICENSE.txt"),
    ]
    for folder in ("dist", "media"):
        base = root / folder
        if not base.is_dir():
            raise FileNotFoundError(base)
        for path in sorted(p for p in base.rglob("*") if p.is_file()):
            files.append((path, f"extension/{path.relative_to(root).as_posix()}"))
    return files


def make_vsix_manifest(manifest: dict) -> str:
    keywords = [str(x) for x in manifest.get("keywords", [])]
    tags = ",".join(dict.fromkeys(keywords + ["block-diagram", "custom-editor", "tree-view"]))
    categories = ",".join(str(x) for x in manifest.get("categories", []))
    extension_kind = manifest.get("extensionKind", ["workspace"])
    if isinstance(extension_kind, str):
        extension_kind = [extension_kind]
    engine = manifest["engines"]["vscode"]
    description = manifest.get("description", "")
    return f'''<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id={quoteattr(manifest['name'])} Version={quoteattr(manifest['version'])} Publisher={quoteattr(manifest['publisher'])} />
    <DisplayName>{xml_text(manifest['displayName'])}</DisplayName>
    <Description xml:space="preserve">{xml_text(description)}</Description>
    <Tags>{xml_text(tags)}</Tags>
    <Categories>{xml_text(categories)}</Categories>
    <GalleryFlags>Public</GalleryFlags>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value={quoteattr(engine)} />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionDependencies" Value="" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionPack" Value="" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value={quoteattr(','.join(extension_kind))} />
      <Property Id="Microsoft.VisualStudio.Code.LocalizedLanguages" Value="" />
      <Property Id="Microsoft.VisualStudio.Code.EnabledApiProposals" Value="" />
      <Property Id="Microsoft.VisualStudio.Code.ExecutesCode" Value="true" />
      <Property Id="Microsoft.VisualStudio.Services.GitHubFlavoredMarkdown" Value="true" />
      <Property Id="Microsoft.VisualStudio.Services.Content.Pricing" Value="Free" />
    </Properties>
    <License>extension/LICENSE.txt</License>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code" />
  </Installation>
  <Dependencies />
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/readme.md" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.Changelog" Path="extension/changelog.md" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE.txt" Addressable="true" />
  </Assets>
</PackageManifest>
'''


def content_types(paths: list[str]) -> str:
    # Match vsce's extension-based OPC content type table.
    defaults: dict[str, str] = {
        ".json": "application/json",
        ".vsixmanifest": "text/xml",
    }
    manual = {
        ".js": "application/javascript",
        ".map": "application/json",
        ".md": "text/markdown",
        ".txt": "text/plain",
        ".css": "text/css",
        ".svg": "image/svg+xml",
    }
    for item in paths:
        suffix = Path(item).suffix.lower()
        if suffix:
            defaults[suffix] = manual.get(suffix) or mimetypes.guess_type(item)[0] or "application/octet-stream"
    body = "".join(
        f'<Default Extension="{xml_text(ext)}" ContentType="{xml_text(content_type)}"/>'
        for ext, content_type in sorted(defaults.items())
    )
    return f'<?xml version="1.0" encoding="utf-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">{body}</Types>\n'


def zip_info(name: str, timestamp: tuple[int, int, int, int, int, int]) -> zipfile.ZipInfo:
    info = zipfile.ZipInfo(name, date_time=timestamp)
    info.compress_type = zipfile.ZIP_DEFLATED
    info.external_attr = (0o100644 & 0xFFFF) << 16
    return info


def package(root: Path, output: Path) -> dict:
    manifest = load_manifest(root)
    files = runtime_files(root)
    output.parent.mkdir(parents=True, exist_ok=True)
    epoch = int(os.environ.get("SOURCE_DATE_EPOCH", "1785812400"))  # 2026-08-04 05:00 UTC
    dt = datetime.fromtimestamp(epoch, timezone.utc)
    stamp = (dt.year, dt.month, dt.day, dt.hour, dt.minute, dt.second)

    virtual: list[tuple[str, bytes]] = [
        ("extension.vsixmanifest", make_vsix_manifest(manifest).encode("utf-8")),
    ]
    package_paths = [arc for _, arc in files]
    virtual.append(("[Content_Types].xml", content_types(package_paths + ["extension.vsixmanifest"]).encode("utf-8")))
    for source, arc in files:
        virtual.append((arc, source.read_bytes()))

    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for arc, content in sorted(virtual, key=lambda item: item[0]):
            archive.writestr(zip_info(arc, stamp), content)

    with zipfile.ZipFile(output) as archive:
        names = set(archive.namelist())
        required = {
            "extension.vsixmanifest",
            "[Content_Types].xml",
            "extension/package.json",
            "extension/dist/extension.js",
            "extension/media/diagram.js",
            "extension/media/diagram.css",
        }
        missing = sorted(required - names)
        if missing:
            raise RuntimeError(f"VSIX validation failed; missing: {missing}")
        packaged_manifest = json.loads(archive.read("extension/package.json"))
        if packaged_manifest["version"] != manifest["version"]:
            raise RuntimeError("Packaged manifest version mismatch")

    return {
        "output": str(output),
        "extension": f"{manifest['publisher']}.{manifest['name']}",
        "version": manifest["version"],
        "files": len(virtual),
        "bytes": output.stat().st_size,
        "packager": "offline dependency-free VSIX packager",
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    root = args.root.resolve()
    manifest = load_manifest(root)
    output = args.out or root / f"{manifest['name']}-{manifest['version']}.vsix"
    result = package(root, output.resolve())
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(f"error: {exc}", file=sys.stderr)
        raise SystemExit(1)
