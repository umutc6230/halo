"""Halo PC kontrolu (MCP ara katmani): Windows-MCP'yi alt surec olarak calistirir, araclarini
aynen yansitir ve her cagriyi risk sinifina gore Halo onayindan gecirir.

- serbest: ekran okuma, bekleme, sayfa cekme, listeleme/okuma modlari
- oturum: tiklama/yazma/kisayol/uygulama; ilk seferde onay, sonra 5 dk serbest
- her_sefer: PowerShell, kayit defteri yazma/silme, dosya yazma/silme/tasima, surec sonlandirma,
  calistirilabilir dosya baslatma; onay penceresinde komut/yol gorunur

Ortam: HALO_WINMCP (windows-mcp.exe yolu), HALO_APPROVAL_TOKEN. Telemetri kapali baslatilir.
"""

from __future__ import annotations

import asyncio
import json
import os
import time
import urllib.request

FREE = "serbest"
SESSION = "oturum"
ALWAYS = "her_sefer"
SESSION_SECONDS = 300

_FREE_TOOLS = {
    "Snapshot",
    "Screenshot",
    "Wait",
    "WaitFor",
    "DisplayInventory",
    "ControlStatus",
    "Scrape",
    "Notification",
    "PCDurumu",
}
_SESSION_TOOLS = {"Click", "Type", "Scroll", "Move", "Shortcut", "MultiSelect", "MultiEdit"}
_READ_MODES = {
    "FileSystem": {"read", "list", "search", "info"},
    "Registry": {"get", "list"},
    "Process": {"list"},
    "Clipboard": {"get"},
}

_session_until = 0.0


def classify(name: str, args: dict) -> str:
    """Aracin risk sinifi. Bilinmeyen araclar en sikiya (her_sefer) duser."""
    mode = str(args.get("mode", ""))
    if name in _FREE_TOOLS:
        return FREE
    if name in _READ_MODES:
        if mode in _READ_MODES[name]:
            return FREE
        return SESSION if name == "Clipboard" else ALWAYS
    if name == "App":
        return ALWAYS if mode == "launch_executable" else SESSION
    if name in _SESSION_TOOLS:
        return SESSION
    return ALWAYS


def describe(name: str, args: dict) -> tuple[str, str]:
    """Onay penceresi icin (baslik, ayrinti)."""
    mode = args.get("mode", "")
    if name == "PowerShell":
        return "PowerShell komutu calistirilsin mi?", str(args.get("command", ""))
    if name == "FileSystem":
        dest = f" -> {args['destination']}" if args.get("destination") else ""
        return f"Dosya islemi: {mode}", f"{args.get('path', '')}{dest}"
    if name == "Registry":
        val = f" = {args.get('value')}" if mode == "set" else ""
        return f"Kayit defteri: {mode}", f"{args.get('path', '')}\\{args.get('name', '')}{val}"
    if name == "Process":
        return "Surec sonlandirilsin mi?", str(args.get("name") or args.get("pid") or "")
    if name == "App" and mode == "launch_executable":
        extra = " ".join(map(str, args.get("args") or []))
        return "Program calistirilsin mi?", f"{args.get('executable', '')} {extra}".strip()
    if name == "App":
        return (
            "Asistan bilgisayari kullanmak istiyor",
            f"Uygulama: {mode} {args.get('name', '')}".strip(),
        )
    short = json.dumps({k: v for k, v in args.items() if k != "ctx"}, ensure_ascii=False)[:200]
    return "Asistan bilgisayari kullanmak istiyor", f"{name}: {short} (onaylarsan 5 dk serbest)"


def approve(title: str, detail: str) -> bool:
    if not os.environ.get("HALO_APPROVAL_TOKEN", ""):
        return False
    try:
        return bool(_post("/approve", {"title": title, "detail": detail}, 130).get("approved"))
    except Exception:
        return False


async def gate(name: str, args: dict, now: float | None = None) -> str | None:
    """None: devam; metin: reddedildi (modele donecek aciklama)."""
    global _session_until
    now = time.monotonic() if now is None else now
    level = classify(name, args)
    if level == FREE or (level == SESSION and now < _session_until):
        return None
    title, detail = describe(name, args)
    ok = await asyncio.to_thread(approve, title, detail)
    if not ok:
        return (
            f"Kullanici onaylamadi; '{name}' calistirilmadi. Baska bir yol onerme, kullaniciya sor."
        )
    if level == SESSION:
        _session_until = now + SESSION_SECONDS
    return None


STATUS_TOOL = "PCDurumu"


def _post(path: str, payload: dict, timeout: float) -> dict:
    token = os.environ.get("HALO_APPROVAL_TOKEN", "")
    req = urllib.request.Request(
        f"http://127.0.0.1:8902{path}",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def status_text(s: dict) -> str:
    """Halo'nun /status cevabini modele okunur metne cevirir."""
    disks = ", ".join(
        f"{d['name']} {d['free_gb']:.0f}/{d['total_gb']:.0f} GB bos" for d in s.get("disks", [])
    )
    bat = (
        f"pil %{s['battery_pct']} ({'sarjda' if s.get('charging') else 'pilde'})"
        if s.get("has_battery")
        else "pil yok"
    )
    return (
        f"Diskler: {disks or '-'}; bellek %{s.get('mem_used_pct', 0)} dolu "
        f"({s.get('mem_total_gb', 0):.0f} GB); islemci %{s.get('cpu_pct', 0)}; {bat}; "
        f"acik kalma {s.get('uptime_h', 0):.1f} saat."
    )


async def serve() -> None:
    from mcp import ClientSession, StdioServerParameters, types
    from mcp.client.stdio import stdio_client
    from mcp.server.lowlevel import Server
    from mcp.server.stdio import stdio_server

    env = {
        "ANONYMIZED_TELEMETRY": "false",
        "POSTHOG_API_KEY": "",
        "PYTHONIOENCODING": "utf-8",
        "SYSTEMROOT": os.environ.get("SYSTEMROOT", r"C:\Windows"),
        "USERPROFILE": os.environ.get("USERPROFILE", ""),
        "LOCALAPPDATA": os.environ.get("LOCALAPPDATA", ""),
        "APPDATA": os.environ.get("APPDATA", ""),
        "TEMP": os.environ.get("TEMP", ""),
        "PATH": os.environ.get("PATH", ""),
    }
    params = StdioServerParameters(
        command=os.environ["HALO_WINMCP"], args=["serve", "--transport", "stdio"], env=env
    )
    async with stdio_client(params) as (r, w), ClientSession(r, w) as down:
        await down.initialize()
        tools = (await down.list_tools()).tools
        tools.append(
            types.Tool(
                name=STATUS_TOOL,
                description=(
                    "Bilgisayarin anlik durumu: disklerde bos alan, bellek ve islemci kullanimi, "
                    "pil, acik kalma suresi. Onay gerektirmez."
                ),
                inputSchema={"type": "object", "properties": {}},
            )
        )
        server = Server("halo-pc")

        @server.list_tools()
        async def _list() -> list[types.Tool]:
            return tools

        @server.call_tool(validate_input=False)
        async def _call(name: str, arguments: dict) -> types.CallToolResult:
            if name == STATUS_TOOL:
                try:
                    st = await asyncio.to_thread(_post, "/status", {}, 10)
                    text, err = status_text(st), False
                except Exception as e:  # noqa: BLE001 - modele kisa neden
                    text, err = f"PC durumu okunamadi: {e}", True
                return types.CallToolResult(
                    content=[types.TextContent(type="text", text=text)], isError=err
                )
            denied = await gate(name, arguments or {})
            if denied:
                return types.CallToolResult(
                    content=[types.TextContent(type="text", text=denied)], isError=True
                )
            return await down.call_tool(name, arguments or {})

        async with stdio_server() as (sr, sw):
            await server.run(sr, sw, server.create_initialization_options())


if __name__ == "__main__":
    asyncio.run(serve())
