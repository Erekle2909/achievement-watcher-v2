"""Offline test adapter from a verified web game event to the packaged native stats API."""
import ctypes
import hashlib
import json
import os
import shutil
import sys
import time
from pathlib import Path

profile, bank, earned_file = [Path(x).resolve() for x in sys.argv[1:4]]
event = json.loads(earned_file.read_text(encoding="utf-8"))
assert event["game"] == "Antimatter Dimensions" and event["unlocked"] is True and event["id"] == 11
assert event["titleAppId"] == "1399720" and event["achievement"] == "You gotta start somewhere"
assert event["notice"] == "Achievement: " + event["achievement"]
appid = event["titleAppId"]
key = "Achievement" + str(event["id"])
producer = profile / "offline-native-producer"
producer.mkdir(exist_ok=False)
for name in ["APPDATA", "LOCALAPPDATA", "PUBLIC", "PROGRAMDATA", "USERPROFILE", "TMP", "TEMP"]:
    folder = profile / name
    folder.mkdir(exist_ok=True)
    os.environ[name] = str(folder)
save_root = profile / "APPDATA" / "GSE Saves"
save_root.mkdir(exist_ok=True)
settings = producer / "steam_settings"
settings.mkdir()
write = lambda name, content: (settings / name).write_text(content, encoding="utf-8")
write("configs.user.ini", "[user::general]\naccount_name=Offline Acceptance\nlanguage=english\n[user::saves]\nlocal_save_path=" + save_root.as_posix() + "\n")
write("configs.main.ini", "[main::connectivity]\ndisable_networking=1\noffline=1\n")
write("configs.overlay.ini", "[overlay::general]\nenable_experimental_overlay=0\n")
write("steam_appid.txt", appid)
(producer / "steam_appid.txt").write_text(appid, encoding="ascii")
write("achievements.json", json.dumps([{"name":key,"displayName":event["achievement"],"description":"Buy a 1st Antimatter Dimension.","hidden":"0"}]))
seed = json.loads((bank / "dll-bank.seed.json").read_text(encoding="utf-8"))
entry = next(x for x in seed["dlls"] if x["id"] == seed["active"])
for name, field in [("steam_api64.dll","sha256_api"),("steamclient64.dll","sha256_steamclient")]:
    source = bank / entry["bundle_dir"] / name
    assert hashlib.sha256(source.read_bytes()).hexdigest().upper() == entry[field].upper()
    shutil.copyfile(source, producer / name)
os.chdir(producer)
os.environ["SteamAppId"] = appid
os.environ["SteamGameId"] = appid
os.add_dll_directory(str(producer))
lib = ctypes.CDLL(str(producer / "steam_api64.dll"))
def fn(name, result, *args):
    export = getattr(lib, name)
    export.restype, export.argtypes = result, list(args)
    return export
yes = ctypes.c_bool
ptr = ctypes.c_void_p
name_arg = ctypes.c_char_p
init = fn("SteamAPI_Init", yes)
shutdown = fn("SteamAPI_Shutdown", None)
assert init(), "native init failed"
try:
    stats = fn("SteamAPI_SteamUserStats_v012", ptr)()
    assert stats, "stats interface unavailable"
    request = fn("SteamAPI_ISteamUserStats_RequestCurrentStats", yes, ptr)
    set_earned = fn("SteamAPI_ISteamUserStats_SetAchievement", yes, ptr, name_arg)
    store = fn("SteamAPI_ISteamUserStats_StoreStats", yes, ptr)
    query = fn("SteamAPI_ISteamUserStats_GetAchievement", yes, ptr, name_arg, ctypes.POINTER(yes))
    before, after = yes(), yes()
    assert request(stats)
    assert query(stats, key.encode(), ctypes.byref(before)) and not before.value
    assert set_earned(stats,key.encode()) and store(stats)
    assert query(stats, key.encode(), ctypes.byref(after)) and after.value
    fn("SteamAPI_RunCallbacks", None)()
finally:
    shutdown()
files=list(save_root.rglob("achievements.json"))
assert len(files)==1, f"unexpected native save paths: {files}"
save=json.loads(files[0].read_text(encoding="utf-8-sig"))
assert save[key]["earned"] is True and abs(time.time()-save[key]["earned_time"]) < 60
report={"producer":"test bridge to bundled offline native Steam-compatible stats API","source":event,"key":key,"dll_sha256":entry["sha256_api"],"save":files[0].relative_to(profile).as_posix(),"physical_save_json":save,"before":before.value,"after":after.value,"store_stats":True,"networking":False}
(profile/"native-result.json").write_text(json.dumps(report,indent=2),encoding="utf-8")
print(json.dumps(report))
