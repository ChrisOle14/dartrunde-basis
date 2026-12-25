# Aufruf: python werkzeuge/test_sicher_speichern.py
"""Test: Schreiben mittendrin abbrechen -> alte Datei bleibt heil; kaputte Datei -> .bak wird genommen."""
import ast, json, os, sys, tempfile, time

def helfer(datei):
    src = open(datei, encoding="utf-8").read()
    mod = ast.parse(src)
    fn = [n for n in mod.body if isinstance(n, ast.FunctionDef) and n.name in ("json_sicher_speichern", "json_sicher_laden")]
    assert len(fn) == 2, datei
    ns = {"json": json, "os": os, "time": time}
    exec(compile(ast.Module(body=fn, type_ignores=[]), datei, "exec"), ns)
    return ns

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
for datei in sys.argv[1:] or [os.path.join(BASE, "kern", "speichern.py")]:
    ns = helfer(datei)
    sp, la = ns["json_sicher_speichern"], ns["json_sicher_laden"]
    d = tempfile.mkdtemp()
    p = os.path.join(d, "kalibrierung.json")
    sp(p, {"0": {"pts": [1, 2]}})
    sp(p, {"0": {"pts": [3, 4]}})
    assert la(p) == {"0": {"pts": [3, 4]}}
    assert json.load(open(p + ".bak")) == {"0": {"pts": [1, 2]}}

    # 1) Abbruch mitten im Schreiben (halb geschrieben, dann Absturz)
    class Kaputt:
        def __repr__(self): raise RuntimeError("Strom weg")
    try:
        sp(p, {"0": {"pts": [9, 9]}, "x": [1] * 1000 + [Kaputt()]}, default=repr)
        raise SystemExit("haette abbrechen muessen")
    except RuntimeError:
        pass
    assert la(p) == {"0": {"pts": [3, 4]}}, "alte Datei nicht heil"
    print("  Abbruch beim Schreiben: alte Datei heil")

    # 2) Abbruch bei fsync
    echt = os.fsync
    ns["os"] = type("o", (), {**{k: getattr(os, k) for k in dir(os) if not k.startswith("__")}, "fsync": staticmethod(lambda fd: (_ for _ in ()).throw(OSError("Strom weg")))})
    try:
        sp(p, {"neu": 1})
        raise SystemExit("haette abbrechen muessen")
    except OSError:
        pass
    ns["os"] = os
    assert la(p) == {"0": {"pts": [3, 4]}}
    print("  Abbruch bei fsync: alte Datei heil")

    # 3) Datei leer/kaputt (wie frueher nach Stromausfall) -> .bak wird genommen
    open(p, "w").close()
    assert la(p, {}) == {"0": {"pts": [1, 2]}}
    # kaputte Datei darf die gute .bak beim naechsten Speichern nicht ueberschreiben
    sp(p, {"0": {"pts": [5, 5]}})
    assert json.load(open(p + ".bak")) == {"0": {"pts": [1, 2]}}
    # 4) beides kaputt / fehlt -> Ersatz
    open(p, "w").write("{halb")
    os.remove(p + ".bak")
    assert la(p, {}) == {}
    assert la(os.path.join(d, "gibtsnicht.json"), []) == []
    print(datei, "OK")
