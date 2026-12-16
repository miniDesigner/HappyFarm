#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生成软件著作权源程序文档（HTML）。

规范口径（《申报文档生成-内容总览》§3.3）：
  - 前 30 页 + 后 30 页，共 60 页；
  - 每页 50 行；
  - A4 版式，页眉含软件名与版本号，页脚含页码；
  - 源码拼接顺序：入口 -> 主类 -> 世界 -> 实体 -> 系统 -> 局外 -> 数据 -> 网络 -> 工具；
  - HTML 转义 + UTF-8，可直接用 Word 打开并另存 PDF；
  - tests / tools / 二进制素材不纳入源程序。

用法：
  python tools/gen-copyright-source.py
  python tools/gen-copyright-source.py --version V0.92 --out docs/申报/01_软件著作权/真心农场V0.92-源程序.html
"""

from __future__ import annotations

import argparse
import html
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# 拼接顺序按规范 §3.3；每组内按文件名排序保证可复现。
GROUPS: list[tuple[str, list[str]]] = [
    ("入口", ["game.js"]),
    ("主类", ["src/game/Game.js", "src/game/GameState.js"]),
    ("世界", ["src/utils/iso.js", "src/utils/scene.js", "src/utils/sceneArt.js", "src/utils/viewport.js"]),
    ("实体", ["src/entity/AnimalHabitat.js", "src/entity/FarmTile.js", "src/entity/Player.js", "src/entity/Workshop.js"]),
    ("系统", ["src/system/InputSystem.js", "src/system/RenderSystem.js", "src/system/SaveSystem.js"]),
    ("局外", ["src/openDataContext/index.js"]),
    ("数据", ["src/data/ConfigLoader.js", "src/data/configs.js", "src/data/expansion.js",
              "src/data/featureBuildings.js", "src/data/longterm.js"]),
    ("网络", ["src/services/AnalyticsService.js", "src/services/AuthService.js",
              "src/services/CloudSaveService.js", "src/services/ComplianceService.js",
              "src/services/FriendService.js", "src/services/OpenDataBridge.js",
              "src/services/WxProfileService.js"]),
    ("工具", ["src/utils/draw.js", "src/utils/fx.js"]),
]

LINES_PER_PAGE = 50
TOTAL_PAGES = 60
HALF_PAGES = TOTAL_PAGES // 2
SOFTWARE_NAME = "真心农场"


def collect_lines() -> tuple[list[str], dict[str, int]]:
    """按规范顺序收集源码行，返回（行列表, 每文件行数）。"""
    lines: list[str] = []
    per_file: dict[str, int] = {}
    for group, paths in GROUPS:
        lines.append(f"===== {group} =====")
        for rel in sorted(paths):
            path = ROOT / rel
            if not path.exists():
                continue
            content = path.read_text(encoding="utf-8", errors="replace")
            file_lines = content.splitlines()
            per_file[rel] = len(file_lines)
            lines.append(f"----- {rel} ({len(file_lines)} lines) -----")
            lines.extend(file_lines)
    return lines, per_file


def select_pages(lines: list[str]) -> list[str]:
    """前 30 页 + 后 30 页：源码不足时全部保留并重复补足页数由分页器处理。"""
    total = len(lines)
    head_count = HALF_PAGES * LINES_PER_PAGE
    tail_count = HALF_PAGES * LINES_PER_PAGE
    if total <= head_count + tail_count:
        return lines
    return lines[:head_count] + lines[-tail_count:]


def esc(text: str) -> str:
    return html.escape(text, quote=False)


def build_html(version: str, lines: list[str], source_total: int) -> str:
    selected = select_pages(lines)
    pages = [
        selected[i * LINES_PER_PAGE:(i + 1) * LINES_PER_PAGE]
        for i in range(TOTAL_PAGES)
    ]
    page_html: list[str] = []
    for index, page in enumerate(pages, start=1):
        body = "\n".join(f"{index * LINES_PER_PAGE - LINES_PER_PAGE + line_no:04d}  {esc(line)}"
                         for line_no, line in enumerate(page, start=1))
        page_html.append(f"""<section class="page">
  <header class="hdr">{SOFTWARE_NAME} V{version.lstrip('V')} 源程序</header>
  <pre class="code">{body}</pre>
  <footer class="ftr">第 {index} 页 / 共 {TOTAL_PAGES} 页　（源文件共 {source_total} 行）</footer>
</section>""")
    return """<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8">
<title>""" + f"{SOFTWARE_NAME} V{version.lstrip('V')} 源程序" + """</title>
<style>
@page { size: A4; margin: 16mm 14mm 16mm 14mm; }
* { box-sizing: border-box; }
body { font-family: "Consolas", "Courier New", "Microsoft YaHei", monospace; margin: 0; color: #111; }
.page { width: 182mm; height: 265mm; page-break-after: always; position: relative; padding-top: 10mm; }
.page:last-child { page-break-after: auto; }
.hdr { font-size: 10pt; font-weight: bold; border-bottom: 1px solid #666; padding-bottom: 3mm; margin-bottom: 4mm; }
.code { font-size: 7.2pt; line-height: 1.16; margin: 0; white-space: pre-wrap; word-break: break-all; }
.ftr { position: absolute; bottom: 0; left: 0; right: 0; font-size: 8pt; text-align: center; border-top: 1px solid #999; padding-top: 2mm; }
</style></head><body>
""" + "\n".join(page_html) + "\n</body></html>\n"


def main() -> int:
    parser = argparse.ArgumentParser(description="生成软著源程序 HTML")
    parser.add_argument("--version", default="V0.92", help="软件版本号，默认 V0.92")
    parser.add_argument("--out", default="", help="输出 HTML 路径")
    parser.add_argument("--stats", default="", help="将统计结果写入 JSON 文件")
    args = parser.parse_args()

    lines, per_file = collect_lines()
    total_lines = sum(per_file.values())
    out = Path(args.out) if args.out else ROOT / "docs" / "申报" / "01_软件著作权" / f"{SOFTWARE_NAME}{args.version}-源程序.html"
    if not out.is_absolute():
        out = ROOT / out
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(build_html(args.version, lines, total_lines), encoding="utf-8")

    stats = {
        "version": args.version,
        "softwareName": SOFTWARE_NAME,
        "sourceFiles": len(per_file),
        "sourceLines": total_lines,
        "submittedPages": TOTAL_PAGES,
        "linesPerPage": LINES_PER_PAGE,
        "selectedLines": len(select_pages(lines)),
        "html": str(out.relative_to(ROOT)).replace("\\", "/"),
        "perFile": per_file,
    }
    if args.stats:
        stats_path = Path(args.stats)
        if not stats_path.is_absolute():
            stats_path = ROOT / stats_path
        stats_path.parent.mkdir(parents=True, exist_ok=True)
        stats_path.write_text(json.dumps(stats, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({k: v for k, v in stats.items() if k != "perFile"}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
