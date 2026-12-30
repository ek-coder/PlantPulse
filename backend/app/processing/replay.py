from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Dict, List, Optional, Tuple


@dataclass(frozen=True)
class ReplayInputEvent:
    source_event_id: str
    asset_code: str
    work_order_code: str
    event_type: str  # OPEN | CLOSE
    occurred_at: datetime
    received_at: datetime
    payload_hash: str
    first_raw_event_id: Optional[str] = None


@dataclass
class ReconstructedWorkOrder:
    asset_code: str
    work_order_code: str
    status: str  # OPEN, CLOSED, INCOMPLETE, CONFLICT
    opened_at: Optional[datetime]
    closed_at: Optional[datetime]
    duration_seconds: Optional[int]
    lifecycle_quality: str  # VALID, UNMATCHED_OPEN, UNMATCHED_CLOSE, REPEATED_OPEN, REPEATED_CLOSE, CONFLICT
    event_count: int
    open_event_id: Optional[str]
    close_event_id: Optional[str]
    intervals: List[Dict[str, str]] = field(default_factory=list)
    flags: List[str] = field(default_factory=list)


@dataclass
class ReplayIssue:
    event_id: str
    reason: str  # id_conflict, already_open, not_open
    asset_code: Optional[str] = None
    work_order_code: Optional[str] = None
    details: str = ""


@dataclass
class RankedAssetSummary:
    asset_code: str
    downtime_seconds: int
    open_orders: List[str]
    work_order_count: int
    event_count: int


@dataclass
class CanonicalEventOutcome:
    event: ReplayInputEvent
    arrival_delay_seconds: int
    is_delayed: bool
    is_out_of_order: bool
    processing_status: str  # ACCEPTED, CONFLICT_QUARANTINED, ANOMALY_FLAGGED
    lifecycle_flag: Optional[str]


@dataclass
class ReplayOutput:
    ranked_assets: List[RankedAssetSummary]
    issues: List[ReplayIssue]
    work_orders: List[ReconstructedWorkOrder]
    canonical_outcomes: List[CanonicalEventOutcome]
    conflicted_event_ids: set


def _merge_intervals(intervals: List[Tuple[datetime, datetime]]) -> List[Tuple[datetime, datetime]]:
    if not intervals:
        return []
    sorted_iv = sorted(intervals, key=lambda x: (x[0], x[1]))
    merged = [sorted_iv[0]]
    for start, end in sorted_iv[1:]:
        prev_start, prev_end = merged[-1]
        if start <= prev_end:
            merged[-1] = (prev_start, max(prev_end, end))
        else:
            merged.append((start, end))
    return merged


def run_deterministic_replay(
    versions: List[ReplayInputEvent],
    window_from: Optional[datetime] = None,
    as_of: Optional[datetime] = None,
    known_at: Optional[datetime] = None,
    delay_threshold_seconds: int = 300,
) -> ReplayOutput:
    """
    Reconstructs asset downtime, open work orders, work order lifecycles,
    and lifecycle/conflict issues deterministically from event versions.

    When window_from, as_of, and known_at are provided:
    - Filters to events with occurred_at <= as_of and received_at <= known_at
    - Uses events before window_from to reconstruct prior open state
    - Clips downtime intervals to [window_from, as_of) and takes their union per asset
    - Uses as_of as temporary end for still-open work orders
    """
    if known_at is not None:
        visible = [v for v in versions if v.received_at <= known_at]
    else:
        visible = list(versions)

    if as_of is not None:
        visible = [v for v in visible if v.occurred_at <= as_of]

    # Group visible versions by plant-scoped source_event_id
    by_event_id: Dict[str, List[ReplayInputEvent]] = defaultdict(list)
    for v in visible:
        by_event_id[v.source_event_id].append(v)

    issues: List[ReplayIssue] = []
    conflicted_event_ids = set()
    unconflicted: List[ReplayInputEvent] = []
    conflict_outcomes: List[CanonicalEventOutcome] = []

    for event_id, group in sorted(by_event_id.items(), key=lambda kv: kv[0]):
        # Deduplicate identical canonical content (same asset, wo, type, occurred_at, received_at)
        unique_signatures = {}
        for item in group:
            sig = (
                item.asset_code,
                item.work_order_code,
                item.event_type,
                item.occurred_at.astimezone(timezone.utc),
                item.received_at.astimezone(timezone.utc),
            )
            if sig not in unique_signatures:
                unique_signatures[sig] = item

        if len(unique_signatures) > 1:
            conflicted_event_ids.add(event_id)
            sample = group[0]
            issues.append(
                ReplayIssue(
                    event_id=event_id,
                    reason="id_conflict",
                    asset_code=sample.asset_code,
                    work_order_code=sample.work_order_code,
                    details=f"Conflicting payloads ({len(unique_signatures)} distinct versions) for event_id '{event_id}'",
                )
            )
            for item in unique_signatures.values():
                delay = int((item.received_at - item.occurred_at).total_seconds())
                conflict_outcomes.append(
                    CanonicalEventOutcome(
                        event=item,
                        arrival_delay_seconds=delay,
                        is_delayed=delay > delay_threshold_seconds,
                        is_out_of_order=False,
                        processing_status="CONFLICT_QUARANTINED",
                        lifecycle_flag="id_conflict",
                    )
                )
        else:
            unconflicted.append(next(iter(unique_signatures.values())))

    # Determine out-of-order arrivals relative to received_at stream
    by_received = sorted(unconflicted, key=lambda e: (e.received_at, e.source_event_id))
    out_of_order_ids = set()
    max_occurred_seen: Optional[datetime] = None
    for ev in by_received:
        if max_occurred_seen is not None and ev.occurred_at < max_occurred_seen:
            out_of_order_ids.add(ev.source_event_id)
        if max_occurred_seen is None or ev.occurred_at > max_occurred_seen:
            max_occurred_seen = ev.occurred_at

    # Deterministic ascending replay order: occurred_at ASC, event_id ASCII ASC
    ordered = sorted(unconflicted, key=lambda e: (e.occurred_at, e.source_event_id))

    # Track assets with at least one visible, unconflicted event
    assets_seen = sorted({e.asset_code for e in ordered})
    asset_event_counts: Dict[str, int] = defaultdict(int)
    for e in ordered:
        asset_event_counts[e.asset_code] += 1

    # Track work orders keyed by (asset_code, work_order_code)
    wo_state: Dict[Tuple[str, str], Dict] = {}
    event_flags: Dict[str, Optional[str]] = {}

    for ev in ordered:
        key = (ev.asset_code, ev.work_order_code)
        if key not in wo_state:
            wo_state[key] = {
                "is_open": False,
                "current_open_at": None,
                "current_open_event_id": None,
                "first_opened_at": None,
                "last_closed_at": None,
                "first_open_event_id": None,
                "last_close_event_id": None,
                "intervals": [],  # closed (start, end, open_eid, close_eid)
                "flags": [],
                "event_count": 0,
            }
        st = wo_state[key]
        st["event_count"] += 1

        if ev.event_type == "OPEN":
            if st["is_open"]:
                issues.append(
                    ReplayIssue(
                        event_id=ev.source_event_id,
                        reason="already_open",
                        asset_code=ev.asset_code,
                        work_order_code=ev.work_order_code,
                        details=f"OPEN event '{ev.source_event_id}' received while {ev.asset_code}/{ev.work_order_code} was already open",
                    )
                )
                if "REPEATED_OPEN" not in st["flags"]:
                    st["flags"].append("REPEATED_OPEN")
                event_flags[ev.source_event_id] = "already_open"
            else:
                st["is_open"] = True
                st["current_open_at"] = ev.occurred_at
                st["current_open_event_id"] = ev.source_event_id
                if st["first_opened_at"] is None:
                    st["first_opened_at"] = ev.occurred_at
                    st["first_open_event_id"] = ev.source_event_id
                event_flags[ev.source_event_id] = None
        elif ev.event_type == "CLOSE":
            if not st["is_open"]:
                issues.append(
                    ReplayIssue(
                        event_id=ev.source_event_id,
                        reason="not_open",
                        asset_code=ev.asset_code,
                        work_order_code=ev.work_order_code,
                        details=f"CLOSE event '{ev.source_event_id}' received while {ev.asset_code}/{ev.work_order_code} was closed",
                    )
                )
                if "UNMATCHED_CLOSE" not in st["flags"]:
                    st["flags"].append("UNMATCHED_CLOSE")
                event_flags[ev.source_event_id] = "not_open"
            else:
                open_at = st["current_open_at"]
                st["intervals"].append(
                    (open_at, ev.occurred_at, st["current_open_event_id"], ev.source_event_id)
                )
                st["is_open"] = False
                st["current_open_at"] = None
                st["current_open_event_id"] = None
                st["last_closed_at"] = ev.occurred_at
                st["last_close_event_id"] = ev.source_event_id
                event_flags[ev.source_event_id] = None

    # Build canonical outcomes
    canonical_outcomes: List[CanonicalEventOutcome] = []
    for ev in ordered:
        delay = int((ev.received_at - ev.occurred_at).total_seconds())
        flag = event_flags.get(ev.source_event_id)
        canonical_outcomes.append(
            CanonicalEventOutcome(
                event=ev,
                arrival_delay_seconds=delay,
                is_delayed=delay > delay_threshold_seconds,
                is_out_of_order=ev.source_event_id in out_of_order_ids,
                processing_status="ANOMALY_FLAGGED" if flag else "ACCEPTED",
                lifecycle_flag=flag,
            )
        )
    canonical_outcomes.extend(conflict_outcomes)

    # Reconstruct work order records
    work_orders: List[ReconstructedWorkOrder] = []
    asset_intervals: Dict[str, List[Tuple[datetime, datetime]]] = defaultdict(list)
    asset_open_orders: Dict[str, List[str]] = defaultdict(list)
    asset_wo_counts: Dict[str, int] = defaultdict(int)

    effective_as_of = as_of or (
        max((e.occurred_at for e in ordered), default=datetime.now(timezone.utc))
    )

    for (asset_code, wo_code), st in sorted(wo_state.items()):
        asset_wo_counts[asset_code] += 1
        flags = list(st["flags"])

        if st["is_open"]:
            status = "OPEN"
            if "UNMATCHED_CLOSE" in flags or "REPEATED_OPEN" in flags:
                lifecycle_quality = flags[0]
            else:
                lifecycle_quality = "VALID"
            asset_open_orders[asset_code].append(wo_code)
            # For asset downtime union, open order uses as_of as temporary end
            if st["current_open_at"] is not None:
                asset_intervals[asset_code].append((st["current_open_at"], effective_as_of))
            total_closed_dur = sum(
                int((end - start).total_seconds()) for start, end, _, _ in st["intervals"]
            )
            duration_seconds = total_closed_dur if st["intervals"] else None
        else:
            if st["intervals"]:
                status = "CLOSED"
                lifecycle_quality = flags[0] if flags else "VALID"
                duration_seconds = sum(
                    int((end - start).total_seconds()) for start, end, _, _ in st["intervals"]
                )
            else:
                # Only unmatched CLOSE event(s), never opened
                status = "INCOMPLETE"
                lifecycle_quality = "UNMATCHED_CLOSE"
                duration_seconds = None

        for start, end, _, _ in st["intervals"]:
            asset_intervals[asset_code].append((start, end))

        serialized_intervals = [
            {
                "opened_at": s.isoformat(),
                "closed_at": e.isoformat(),
                "open_event_id": oe,
                "close_event_id": ce,
                "duration_seconds": int((e - s).total_seconds()),
            }
            for s, e, oe, ce in st["intervals"]
        ]
        if st["is_open"] and st["current_open_at"] is not None:
            serialized_intervals.append(
                {
                    "opened_at": st["current_open_at"].isoformat(),
                    "closed_at": None,
                    "open_event_id": st["current_open_event_id"],
                    "close_event_id": None,
                    "duration_seconds": None,
                }
            )

        work_orders.append(
            ReconstructedWorkOrder(
                asset_code=asset_code,
                work_order_code=wo_code,
                status=status,
                opened_at=st["first_opened_at"],
                closed_at=st["last_closed_at"] if not st["is_open"] else None,
                duration_seconds=duration_seconds,
                lifecycle_quality=lifecycle_quality,
                event_count=st["event_count"],
                open_event_id=st["first_open_event_id"],
                close_event_id=st["last_close_event_id"] if not st["is_open"] else None,
                intervals=serialized_intervals,
                flags=flags,
            )
        )

    # Also detect any work order whose only events were conflicted (for live state visibility)
    ranked_assets: List[RankedAssetSummary] = []
    for asset_code in assets_seen:
        ivs = asset_intervals.get(asset_code, [])
        if window_from is not None and as_of is not None:
            clipped = []
            for s, e in ivs:
                cs = max(s, window_from)
                ce = min(e, as_of)
                if cs < ce:
                    clipped.append((cs, ce))
            merged = _merge_intervals(clipped)
        else:
            merged = _merge_intervals([(s, e) for s, e in ivs if s < e])

        downtime_seconds = sum(int((e - s).total_seconds()) for s, e in merged)
        open_orders = sorted(asset_open_orders.get(asset_code, []))
        ranked_assets.append(
            RankedAssetSummary(
                asset_code=asset_code,
                downtime_seconds=downtime_seconds,
                open_orders=open_orders,
                work_order_count=asset_wo_counts.get(asset_code, 0),
                event_count=asset_event_counts.get(asset_code, 0),
            )
        )

    ranked_assets.sort(key=lambda a: (-a.downtime_seconds, a.asset_code))
    issues.sort(key=lambda i: (i.event_id, i.reason))

    return ReplayOutput(
        ranked_assets=ranked_assets,
        issues=issues,
        work_orders=work_orders,
        canonical_outcomes=canonical_outcomes,
        conflicted_event_ids=conflicted_event_ids,
    )
