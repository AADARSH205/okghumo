import hmac
import json
import uuid
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Header, Request, Response
from fastapi.responses import JSONResponse

from app.core.config import get_settings
from app.models.schemas import ModifyHoldRequest, ValidateAndHoldRequest
from app.services.availability_service import availability_service
from app.services.hold_service import hold_service
from app.services.safety_service import safety_service

router = APIRouter(tags=["mcp"])

SUPPORTED_PROTOCOL_VERSIONS = {"2025-11-25", "2025-06-18", "2024-11-05"}

DESTINATIONS_DIRECTORY = [
    {"id": "rishikesh", "name": "Rishikesh", "state": "Uttarakhand", "activities_count": 160, "starting_price_inr": 500},
    {"id": "mussoorie", "name": "Mussoorie", "state": "Uttarakhand", "activities_count": 34, "starting_price_inr": 300},
    {"id": "jaipur", "name": "Jaipur", "state": "Rajasthan", "activities_count": 32, "starting_price_inr": 250},
    {"id": "tehri", "name": "Tehri", "state": "Uttarakhand", "activities_count": 12, "starting_price_inr": 300},
    {"id": "jim-corbett", "name": "Jim Corbett", "state": "Uttarakhand", "activities_count": 6, "starting_price_inr": 1600},
    {"id": "goa", "name": "Goa", "state": "Goa", "activities_count": 3, "starting_price_inr": 3250},
    {"id": "manali", "name": "Manali", "state": "Himachal Pradesh", "activities_count": 2, "starting_price_inr": 3500},
    {"id": "mount-abu", "name": "Mount Abu", "state": "Rajasthan", "activities_count": 2, "starting_price_inr": 35399},
    {"id": "bir-billings", "name": "Bir Billing", "state": "Himachal Pradesh", "activities_count": 0, "starting_price_inr": 0},
]

MCP_SERVER_INSTRUCTIONS = (
    "Provides adventure destination lookup, live weekend slot availability, physical safety screening, "
    "and 15-minute provisional seat holds for OkGhumo across 9 Indian destinations. "
    "Use check_slot_availability before create_seat_hold. Temporary holds expire after 15 minutes and are not confirmed bookings."
)

MCP_TOOLS: List[Dict[str, Any]] = [
    {
        "name": "list_destinations",
        "title": "List Adventure Destinations",
        "description": (
            "Lists the 9 supported Indian adventure destinations, activity counts, and starting prices in INR. "
            "Do not use for checking live seat capacity on a specific departure slot."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "state_filter": {
                    "type": "string",
                    "description": "Optional Indian state name filter such as Uttarakhand, Rajasthan, Goa, or Himachal Pradesh.",
                }
            },
            "additionalProperties": False,
        },
        "annotations": {
            "readOnlyHint": True,
            "destructiveHint": False,
            "openWorldHint": False,
        },
        "securitySchemes": [{"type": "noauth"}],
        "_meta": {"securitySchemes": [{"type": "noauth"}]},
    },
    {
        "name": "check_slot_availability",
        "title": "Check Live Slot Availability",
        "description": (
            "Checks live departure slots, open seat counts, and per-person INR prices for a given activity and group size. "
            "Do not use to reserve or hold seats."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "activity_id": {
                    "type": "string",
                    "enum": ["ACT_RAFTING_16KM", "ACT_BUNGEE_83M", "ACT_GIANT_SWING", "ACT_CLIFF_CAMP"],
                    "description": "Target activity identifier.",
                },
                "party_size": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 30,
                    "description": "Number of participants in the group.",
                },
            },
            "required": ["activity_id", "party_size"],
            "additionalProperties": False,
        },
        "annotations": {
            "readOnlyHint": True,
            "destructiveHint": False,
            "openWorldHint": False,
        },
        "securitySchemes": [{"type": "noauth"}],
        "_meta": {"securitySchemes": [{"type": "noauth"}]},
    },
    {
        "name": "evaluate_activity_safety",
        "title": "Evaluate Activity Safety Rules",
        "description": (
            "Evaluates age, weight in kg, and disclosed medical flags against hard operator safety rules for an activity. "
            "Do not use as medical advice."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "activity_id": {
                    "type": "string",
                    "enum": ["ACT_RAFTING_16KM", "ACT_BUNGEE_83M", "ACT_GIANT_SWING", "ACT_CLIFF_CAMP"],
                    "description": "Target activity identifier.",
                },
                "party_size": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 30,
                    "description": "Number of participants.",
                },
                "weights_kg": {
                    "type": "array",
                    "items": {"type": "number", "minimum": 10, "maximum": 250},
                    "description": "Participant weights in kilograms.",
                },
                "ages": {
                    "type": "array",
                    "items": {"type": "integer", "minimum": 1, "maximum": 100},
                    "description": "Participant ages in years.",
                },
            },
            "required": ["activity_id", "party_size"],
            "additionalProperties": False,
        },
        "annotations": {
            "readOnlyHint": True,
            "destructiveHint": False,
            "openWorldHint": False,
        },
        "securitySchemes": [{"type": "noauth"}],
        "_meta": {"securitySchemes": [{"type": "noauth"}]},
    },
    {
        "name": "create_seat_hold",
        "title": "Create 15-Minute Seat Hold",
        "description": (
            "Creates an additive 15-minute temporary seat hold on an open departure slot with zero payment. "
            "Safe to retry with the same request_id. Do not use without user confirmation of slot and group size."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "activity_id": {
                    "type": "string",
                    "enum": ["ACT_RAFTING_16KM", "ACT_BUNGEE_83M", "ACT_GIANT_SWING", "ACT_CLIFF_CAMP"],
                    "description": "Activity identifier to hold.",
                },
                "slot_id": {
                    "type": "string",
                    "description": "Departure slot identifier returned by check_slot_availability.",
                },
                "seats": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 20,
                    "description": "Number of seats to hold.",
                },
                "guest_name": {
                    "type": "string",
                    "maxLength": 80,
                    "description": "Lead guest name for the hold.",
                },
                "request_id": {
                    "type": "string",
                    "maxLength": 64,
                    "description": "Optional idempotency key so retries return the same hold.",
                },
            },
            "required": ["activity_id", "slot_id", "seats", "guest_name"],
            "additionalProperties": False,
        },
        "annotations": {
            "readOnlyHint": False,
            "destructiveHint": False,
            "openWorldHint": True,
        },
        "securitySchemes": [{"type": "noauth"}],
        "_meta": {"securitySchemes": [{"type": "noauth"}]},
    },
    {
        "name": "resize_seat_hold",
        "title": "Resize Existing Seat Hold",
        "description": (
            "Changes the seat count on an active 15-minute temporary hold if contiguous slot capacity allows. "
            "Do not use to cancel a hold."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "hold_id": {
                    "type": "string",
                    "description": "Active hold identifier returned by create_seat_hold.",
                },
                "new_seats": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 20,
                    "description": "Updated total seat count for the group.",
                },
                "request_id": {
                    "type": "string",
                    "maxLength": 64,
                    "description": "Optional idempotency key.",
                },
            },
            "required": ["hold_id", "new_seats"],
            "additionalProperties": False,
        },
        "annotations": {
            "readOnlyHint": False,
            "destructiveHint": True,
            "openWorldHint": True,
        },
        "securitySchemes": [{"type": "noauth"}],
        "_meta": {"securitySchemes": [{"type": "noauth"}]},
    },
]


def _jsonrpc_ok(req_id: Any, result: Dict[str, Any]) -> JSONResponse:
    return JSONResponse(content={"jsonrpc": "2.0", "id": req_id, "result": result})


def _jsonrpc_err(req_id: Any, code: int, message: str) -> JSONResponse:
    return JSONResponse(content={"jsonrpc": "2.0", "id": req_id, "error": {"code": code, "message": message}})


async def _execute_mcp_tool(
    name: str,
    arguments: Dict[str, Any],
    meta: Dict[str, Any],
    header_subject: Optional[str],
) -> Dict[str, Any]:
    """Execute narrowed MCP tool with strict response-field minimization (no raw DB rows or secrets)."""
    settings = get_settings()
    subject = str(meta.get("openai/subject") or header_subject or "local_eval_subject")[:64]

    if name == "list_destinations":
        sf = str(arguments.get("state_filter") or "").strip().lower()
        items = [
            {
                "id": d["id"],
                "name": d["name"],
                "state": d["state"],
                "activities_count": d["activities_count"],
                "starting_price_inr": d["starting_price_inr"],
            }
            for d in DESTINATIONS_DIRECTORY
            if not sf or sf in d["state"].lower()
        ]
        structured = {"destinations": items}
        return {
            "content": [{"type": "text", "text": json.dumps(structured)}],
            "structuredContent": structured,
            "isError": False,
        }

    if name == "check_slot_availability":
        activity_id = str(arguments["activity_id"])
        party_size = int(arguments["party_size"])
        avail = await availability_service.check_availability(
            operator_id=settings.default_operator_id,
            activity_id=activity_id,
            party_size=party_size,
        )
        minimized_slots = [
            {
                "slot_id": s["slot_id"],
                "label": s["label"],
                "day_label": s["day_label"],
                "available_seats": s["available"],
                "price_per_person_inr": s["price_per_person"],
                "can_fit_party": s["can_fit_party"],
            }
            for s in avail["slots"]
        ]
        structured = {
            "river_status": avail["river_status"],
            "party_size": party_size,
            "slots": minimized_slots,
        }
        return {
            "content": [{"type": "text", "text": json.dumps(structured)}],
            "structuredContent": structured,
            "isError": False,
        }

    if name == "evaluate_activity_safety":
        activity_id = str(arguments["activity_id"])
        party_size = int(arguments["party_size"])
        weights = [float(w) for w in (arguments.get("weights_kg") or [])]
        ages = [int(a) for a in (arguments.get("ages") or [])]
        safety = await safety_service.evaluate(
            operator_id=settings.default_operator_id,
            lead_id=None,
            activity_id=activity_id,
            seats=party_size,
            weights=weights,
            ages=ages,
            persist=False,
        )
        structured = {
            "decision": safety["decision"],
            "reason": safety["reason"],
            "alternative_activity_id": safety.get("alternative_activity_id"),
            "alternative_activity_name": safety.get("alternative_activity_name"),
        }
        return {
            "content": [{"type": "text", "text": json.dumps(structured)}],
            "structuredContent": structured,
            "isError": False,
        }

    if name == "create_seat_hold":
        req_id = str(arguments.get("request_id") or f"mcp_{uuid.uuid4().hex[:10]}")
        guest_name = str(arguments.get("guest_name") or "ChatGPT Guest").strip()[:80]
        synthetic_phone = f"+9196{abs(hash(subject)) % 100000000:08d}"
        hold_res = await hold_service.validate_and_hold(
            ValidateAndHoldRequest(
                call_id=f"mcp_{subject[:24]}",
                request_key=req_id,
                phone=synthetic_phone,
                name=guest_name,
                activity_id=str(arguments["activity_id"]),
                slot_id=str(arguments["slot_id"]),
                seats=int(arguments["seats"]),
                channel="chatgpt_mcp",
                operator_id=settings.default_operator_id,
            )
        )
        structured = {
            "hold_created": bool(hold_res.get("hold_created")),
            "hold_id": hold_res.get("hold_id"),
            "slot_id": hold_res.get("slot_id"),
            "seats": hold_res.get("seats"),
            "total_price_inr": hold_res.get("total_price"),
            "is_confirmed_booking": False,
            "message": hold_res.get("message", ""),
        }
        return {
            "content": [{"type": "text", "text": json.dumps(structured)}],
            "structuredContent": structured,
            "isError": not structured["hold_created"],
        }

    if name == "resize_seat_hold":
        req_id = str(arguments.get("request_id") or f"mcp_mod_{uuid.uuid4().hex[:10]}")
        mod_res = await hold_service.modify_hold(
            ModifyHoldRequest(
                call_id=f"mcp_{subject[:24]}",
                request_key=req_id,
                hold_id=str(arguments["hold_id"]),
                new_party_size=int(arguments["new_seats"]),
                operator_id=settings.default_operator_id,
            )
        )
        structured = {
            "modified": bool(mod_res.get("modified")),
            "hold_id": mod_res.get("hold_id"),
            "seats": mod_res.get("seats"),
            "total_price_inr": mod_res.get("total_price"),
            "message": mod_res.get("message", ""),
        }
        return {
            "content": [{"type": "text", "text": json.dumps(structured)}],
            "structuredContent": structured,
            "isError": not structured["modified"],
        }

    raise ValueError(f"Unknown tool: {name}")


@router.post("/api/mcp")
async def mcp_jsonrpc_endpoint(
    request: Request,
    mcp_protocol_version: Optional[str] = Header(default=None, alias="MCP-Protocol-Version"),
    x_openai_subject: Optional[str] = Header(default=None, alias="x-openai-subject"),
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
):
    # Per chatgpt-plugin skill: refuse unsupported MCP 2.0 header (e.g. 2026-07-28) with 400 so ChatGPT falls back cleanly
    if mcp_protocol_version and mcp_protocol_version not in SUPPORTED_PROTOCOL_VERSIONS:
        return JSONResponse(
            status_code=400,
            content={"error": "unsupported_protocol_version", "supported": sorted(SUPPORTED_PROTOCOL_VERSIONS)},
        )

    body = await request.json()
    method = body.get("method", "")
    req_id = body.get("id")
    params = body.get("params") or {}
    # Always accept params._meta without rejecting unknown keys
    meta = params.get("_meta") if isinstance(params, dict) else {}
    if not isinstance(meta, dict):
        meta = {}

    if method == "initialize":
        requested_ver = str(params.get("protocolVersion") or "2025-11-25")
        negotiated = requested_ver if requested_ver in SUPPORTED_PROTOCOL_VERSIONS else "2025-11-25"
        return _jsonrpc_ok(
            req_id,
            {
                "protocolVersion": negotiated,
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {"name": "okghumo", "version": "1.0.0"},
                "instructions": MCP_SERVER_INSTRUCTIONS,
            },
        )

    if method in ("notifications/initialized", "notifications/cancelled"):
        return Response(status_code=202)

    if method == "ping":
        return _jsonrpc_ok(req_id, {})

    if method == "tools/list":
        return _jsonrpc_ok(req_id, {"tools": MCP_TOOLS})

    if method == "tools/call":
        tool_name = str(params.get("name") or "")
        arguments = params.get("arguments") or {}
        if not isinstance(arguments, dict):
            return _jsonrpc_err(req_id, -32602, "Tool arguments must be an object.")
        tool_def = next((t for t in MCP_TOOLS if t["name"] == tool_name), None)
        if not tool_def:
            return _jsonrpc_err(req_id, -32601, f"Tool '{tool_name}' is not listed.")
        if tool_name in {"create_seat_hold", "resize_seat_hold"}:
            settings = get_settings()
            if not x_api_key or not hmac.compare_digest(x_api_key, settings.internal_api_key):
                return _jsonrpc_err(req_id, -32001, "Authenticated connector identity is required for hold changes.")
        allowed_props = set((tool_def["inputSchema"].get("properties") or {}).keys())
        unknown_args = set(arguments.keys()) - allowed_props
        if unknown_args:
            return _jsonrpc_err(req_id, -32602, f"Unknown tool arguments: {sorted(unknown_args)}")
        required_props = set(tool_def["inputSchema"].get("required") or [])
        missing_args = required_props - set(arguments.keys())
        if missing_args:
            return _jsonrpc_err(req_id, -32602, f"Missing required arguments: {sorted(missing_args)}")

        result = await _execute_mcp_tool(tool_name, arguments, meta, x_openai_subject)
        return _jsonrpc_ok(req_id, result)

    return _jsonrpc_err(req_id, -32601, f"Method '{method}' not found.")
