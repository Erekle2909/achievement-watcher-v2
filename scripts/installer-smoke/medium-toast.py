"""Run only the installed-toast acceptance test with a restricted copy of this user's token."""
import ctypes as ct
from ctypes import wintypes as wt
import os
import msvcrt
from pathlib import Path
import subprocess
import sys

if os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("RUNNER_OS") != "Windows" or \
        os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted" or os.environ.get("AW_MEDIA_SMOKE") != "1":
    raise SystemExit("This check requires an opted-in hosted Windows desktop.")

kernel = ct.WinDLL("kernel32", use_last_error=True)
security = ct.WinDLL("advapi32", use_last_error=True)
ptr = ct.c_void_p
handle = wt.HANDLE


class SidAttributes(ct.Structure):
    _fields_ = [("Sid", ptr), ("Attributes", wt.DWORD)]


class Startup(ct.Structure):
    _fields_ = [("cb", wt.DWORD), ("reserved", wt.LPWSTR), ("desktop", wt.LPWSTR), ("title", wt.LPWSTR),
                ("x", wt.DWORD), ("y", wt.DWORD), ("width", wt.DWORD), ("height", wt.DWORD),
                ("charsX", wt.DWORD), ("charsY", wt.DWORD), ("fill", wt.DWORD), ("flags", wt.DWORD),
                ("show", wt.WORD), ("reservedLength", wt.WORD), ("reservedBytes", ptr),
                ("stdin", handle), ("stdout", handle), ("stderr", handle)]


class ProcessInfo(ct.Structure):
    _fields_ = [("process", handle), ("thread", handle), ("processId", wt.DWORD), ("threadId", wt.DWORD)]


def signature(dll, name, returns, *arguments):
    api = getattr(dll, name)
    api.restype = returns
    api.argtypes = arguments
    return api


def checked(result):
    if not result:
        raise ct.WinError(ct.get_last_error())


get_process = signature(kernel, "GetCurrentProcess", handle)
close = signature(kernel, "CloseHandle", wt.BOOL, handle)
free = signature(kernel, "LocalFree", ptr, ptr)
open_token = signature(security, "OpenProcessToken", wt.BOOL, handle, wt.DWORD, ct.POINTER(handle))
make_sid = signature(security, "ConvertStringSidToSidW", wt.BOOL, wt.LPCWSTR, ct.POINTER(ptr))
length_sid = signature(security, "GetLengthSid", wt.DWORD, ptr)
restrict = signature(security, "CreateRestrictedToken", wt.BOOL, handle, wt.DWORD, wt.DWORD, ct.POINTER(SidAttributes),
                     wt.DWORD, ptr, wt.DWORD, ptr, ct.POINTER(handle))
set_token = signature(security, "SetTokenInformation", wt.BOOL, handle, ct.c_int, ptr, wt.DWORD)
start = signature(security, "CreateProcessAsUserW", wt.BOOL, handle, wt.LPCWSTR, wt.LPWSTR, ptr, ptr, wt.BOOL,
                  wt.DWORD, ptr, wt.LPCWSTR, ct.POINTER(Startup), ct.POINTER(ProcessInfo))
wait = signature(kernel, "WaitForSingleObject", wt.DWORD, handle, wt.DWORD)
exit_code = signature(kernel, "GetExitCodeProcess", wt.BOOL, handle, ct.POINTER(wt.DWORD))


def run():
    original, limited, admin, medium = handle(), handle(), ptr(), ptr()
    child = ProcessInfo()
    try:
        checked(open_token(get_process(), 0x0002 | 0x0008 | 0x0080 | 0x0001, ct.byref(original)))
        checked(make_sid("S-1-5-32-544", ct.byref(admin)))
        checked(make_sid("S-1-16-8192", ct.byref(medium)))
        disabled_admin = SidAttributes(admin, 0)
        # Disable administrator membership and all removable privileges. The child can only lose rights.
        checked(restrict(original, 1, 1, ct.byref(disabled_admin), 0, None, 0, None, ct.byref(limited)))
        integrity = SidAttributes(medium, 0x20)  # SE_GROUP_INTEGRITY
        checked(set_token(limited, 25, ct.byref(integrity), ct.sizeof(integrity) + length_sid(medium)))
        executable = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
        script = Path(__file__).with_name("interactive-toast.ps1").resolve()
        args = [str(executable), "-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(script), "-Verify"]
        command = ct.create_unicode_buffer(subprocess.list2cmdline(args))
        startup = Startup()
        startup.cb = ct.sizeof(startup)
        startup.desktop = r"winsta0\default"
        output = Path(os.environ["GITHUB_WORKSPACE"]) / "artifacts/product-media/restricted-shell.log"
        with open(output, "wb") as log, open(os.devnull, "rb") as stdin:
            os.set_inheritable(log.fileno(), True)
            os.set_inheritable(stdin.fileno(), True)
            startup.flags = 0x100  # STARTF_USESTDHANDLES
            startup.stdin = msvcrt.get_osfhandle(stdin.fileno())
            startup.stdout = startup.stderr = msvcrt.get_osfhandle(log.fileno())
            checked(start(limited, str(executable), command, None, None, True, 0x08000000, None, str(executable.parent),
                          ct.byref(startup), ct.byref(child)))
            if wait(child.process, 180000) != 0:
                raise RuntimeError("The standard-user notification check did not complete within three minutes.")
        code = wt.DWORD()
        checked(exit_code(child.process, ct.byref(code)))
        return code.value
    finally:
        for owned in (child.thread, child.process, limited, original):
            if owned:
                close(owned)
        for sid in (admin, medium):
            if sid:
                free(sid)


sys.exit(run())
