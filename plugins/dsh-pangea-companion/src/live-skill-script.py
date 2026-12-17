"""Run a small command builder with JSON input and no gateway or filesystem API."""
import ast
import builtins
import json
import sys


def expand(source, params):
    tree = ast.parse(source)
    methods = set().union(*(dir(t) for t in (str, int, float, dict, set, tuple, list)))
    for node in ast.walk(tree):
        if isinstance(node, (ast.Import, ast.ImportFrom, ast.ClassDef)):
            raise ValueError("imports and classes are not supported")
        if isinstance(node, ast.Name) and node.id.startswith("__"):
            raise ValueError("private names are not supported")
        if isinstance(node, ast.Attribute):
            if node.attr.startswith("_") or node.attr not in methods:
                raise ValueError("private or non-data attributes are not supported")
            if node.attr in ("format", "format_map"):
                if not isinstance(node.value, ast.Constant) or "._" in str(node.value.value):
                    raise ValueError("only literal format strings without private attributes are supported")
    names = ("all any bool dict enumerate float int isinstance len list max min range reversed "
             "set sorted str sum tuple zip abs round map filter ValueError TypeError KeyError IndexError")
    scope = {"__builtins__": {key: getattr(builtins, key) for key in names.split()}}
    exec(compile(tree, "<skill>", "exec"), scope)
    lines = scope["build"](params)
    if not isinstance(lines, list):
        raise ValueError("build(params) must return a list")
    return lines


if __name__ == "__main__":
    try:
        print(json.dumps(expand(**json.load(sys.stdin))))
    except Exception as error:
        sys.exit(f"{type(error).__name__}: {error}")
