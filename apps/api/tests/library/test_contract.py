"""The code against contracts/openapi.yaml: same operations, same fields, same status codes.

This does not replace trying the endpoints; it catches the quiet drift, such as a field renamed on
one side only. Operations the API does not offer yet are skipped, and listed in the last test so
that a finished phase notices when one is added.
"""

from pathlib import Path
from typing import Any

import pytest
import yaml
from fastapi import FastAPI

from kb_api.main import API_PREFIX, create_app
from tests.conftest import make_settings

CONTRACT = Path(__file__).resolve().parents[4] / "contracts" / "openapi.yaml"
METHODS = {"get", "post", "put", "patch", "delete"}


@pytest.fixture(scope="module")
def contract() -> dict[str, Any]:
    return yaml.safe_load(CONTRACT.read_text(encoding="utf-8"))  # type: ignore[no-any-return]


@pytest.fixture(scope="module")
def built() -> FastAPI:
    return create_app(make_settings())


def operations(document: dict[str, Any], prefix: str = "") -> dict[str, tuple[str, str, Any]]:
    found = {}
    for path, item in document["paths"].items():
        for method, operation in item.items():
            if method in METHODS:
                found[operation["operationId"]] = (method, path.removeprefix(prefix), operation)
    return found


def parameter_names(item_params: list[dict[str, Any]], doc: dict[str, Any]) -> set[str]:
    names = set()
    for parameter in item_params:
        if "$ref" in parameter:
            parameter = doc["components"]["parameters"][parameter["$ref"].rsplit("/", 1)[1]]
        names.add(parameter["name"])
    return names


def contract_parameters(contract: dict[str, Any], path: str, operation: dict[str, Any]) -> set[str]:
    shared = contract["paths"][path].get("parameters", [])
    return parameter_names(shared + operation.get("parameters", []), contract)


def schema_of(document: dict[str, Any], schema: dict[str, Any]) -> dict[str, Any]:
    """Follows a $ref, and merges allOf, so that a schema's own fields can be read."""
    if "$ref" in schema:
        return schema_of(
            document, document["components"]["schemas"][schema["$ref"].rsplit("/", 1)[1]]
        )
    if "allOf" in schema:
        merged: dict[str, Any] = {"properties": {}, "required": []}
        for part in schema["allOf"]:
            resolved = schema_of(document, part)
            merged["properties"].update(resolved.get("properties", {}))
            merged["required"] += resolved.get("required", [])
        return merged
    return schema


def body_schema(document: dict[str, Any], operation: dict[str, Any]) -> dict[str, Any] | None:
    body = operation.get("requestBody")
    if not body:
        return None
    return schema_of(document, body["content"]["application/json"]["schema"])


def response_schema(document: dict[str, Any], operation: dict[str, Any], status: str) -> Any:
    content = operation["responses"][status].get("content")
    if not content:
        return None
    return schema_of(document, content["application/json"]["schema"])


def test_every_operation_the_api_offers_matches_the_contract(
    built: FastAPI, contract: dict[str, Any]
) -> None:
    ours = operations(built.openapi(), API_PREFIX)
    theirs = operations(contract)
    assert ours, "the API offers nothing?"
    problems: list[str] = []
    for operation_id, (method, path, operation) in ours.items():
        if operation_id not in theirs:
            problems.append(f"{operation_id}: not in the contract")
            continue
        c_method, c_path, c_operation = theirs[operation_id]
        if (method, path) != (c_method, c_path):
            problems.append(f"{operation_id}: {method} {path} vs contract {c_method} {c_path}")
            continue
        ours_params = parameter_names(operation.get("parameters", []), built.openapi())
        want = contract_parameters(contract, c_path, c_operation)
        if ours_params != want:
            problems.append(f"{operation_id}: parameters {sorted(ours_params)} vs {sorted(want)}")
        success = {code for code in operation["responses"] if code.startswith("2")}
        wanted = {code for code in c_operation["responses"] if code.startswith("2")}
        if success != wanted:
            problems.append(f"{operation_id}: success codes {sorted(success)} vs {sorted(wanted)}")
        mine, expected = body_schema(built.openapi(), operation), body_schema(contract, c_operation)
        if (mine is None) != (expected is None):
            problems.append(f"{operation_id}: request body present on one side only")
        elif mine and expected:
            problems += _same_fields(f"{operation_id} request", mine, expected)
        for code in wanted & success:
            mine = response_schema(built.openapi(), operation, code)
            expected = response_schema(contract, c_operation, code)
            if (mine is None) != (expected is None):
                problems.append(f"{operation_id} {code}: answer body present on one side only")
            elif mine and expected:
                problems += _same_fields(f"{operation_id} answer {code}", mine, expected)
    assert not problems, "\n" + "\n".join(problems)


def _same_fields(where: str, mine: dict[str, Any], expected: dict[str, Any]) -> list[str]:
    problems = []
    have, want = set(mine.get("properties", {})), set(expected.get("properties", {}))
    if have != want:
        problems.append(f"{where}: fields {sorted(have)} vs contract {sorted(want)}")
    if set(mine.get("required", [])) != set(expected.get("required", [])):
        problems.append(
            f"{where}: required {sorted(mine.get('required', []))} "
            f"vs contract {sorted(expected.get('required', []))}"
        )
    return problems


@pytest.mark.parametrize(
    ("schema", "fields"),
    [
        ("Shelf", ["color", "icon"]),
        ("ShelfCreate", ["color", "icon"]),
        ("Document", ["status"]),
    ],
)
def test_the_allowed_values_match_the_contract(
    built: FastAPI, contract: dict[str, Any], schema: str, fields: list[str]
) -> None:
    def values(document: dict[str, Any], name: str, field: str) -> set[str]:
        prop = document["components"]["schemas"][name]["properties"][field]
        prop = schema_of(document, _first_not_null(prop))
        return set(prop["enum"])

    for field in fields:
        assert values(built.openapi(), schema, field) == values(contract, schema, field), field


def _first_not_null(prop: dict[str, Any]) -> dict[str, Any]:
    for option in prop.get("anyOf", []) or [prop]:
        if option.get("type") != "null":
            return option  # type: ignore[no-any-return]
    return prop


def test_the_operations_not_built_yet_are_the_ones_of_later_phases(
    built: FastAPI, contract: dict[str, Any]
) -> None:
    missing = set(operations(contract)) - set(operations(built.openapi(), API_PREFIX))
    # BE-9 (account, annotations, notes, reading state) and BE-8 (chat).
    expected = {
        "getMe", "updateMe", "deleteMe", "exportMyData",
        "listHighlights", "createHighlight", "updateHighlight", "deleteHighlight",
        "listBookmarks", "createBookmark", "deleteBookmark",
        "listNotes", "createNote", "updateNote", "deleteNote",
        "getReadingState", "saveReadingState",
        "listChats", "createChat", "updateChat", "deleteChat",
        "listMessages", "askQuestion", "stopMessage", "regenerateMessage",
    }  # fmt: skip
    assert missing == expected
