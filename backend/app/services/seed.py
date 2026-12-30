import logging
from pathlib import Path
from typing import Dict

from sqlalchemy.orm import Session

from app.core.security import hash_password
from app.models.entities import Plant, User, UserPlantAccess, WorkspaceSetting
from app.processing.ingestion import ingest_rows_for_plant
from app.processing.parser import parse_file_content

logger = logging.getLogger("plantpulse.seed")


def seed_initial_data(db: Session, load_sample_events: bool = True) -> Dict[str, str]:
    """
    Idempotently seeds default workspace settings, North & South plants,
    role-based demo accounts, plant memberships, and initial sample datasets.
    """
    ws = db.query(WorkspaceSetting).first()
    if not ws:
        ws = WorkspaceSetting(
            workspace_name="PlantPulse Global Operations",
            default_timezone="UTC",
            date_format="YYYY-MM-DD HH:mm:ss",
            theme_preference="light",
            event_delay_threshold_seconds=300,
            long_running_wo_hours=24,
            duplicate_alert_threshold=1,
            quality_score_threshold=90,
            retention_days=365,
        )
        db.add(ws)
        db.flush()

    # Plants
    north = db.query(Plant).filter(Plant.plant_code == "NORTH").first()
    if not north:
        north = Plant(
            plant_code="NORTH",
            name="North Plant",
            description="Primary northern manufacturing and fluid processing facility",
            timezone="UTC",
            location="Sector A · Northern Industrial Corridor",
        )
        db.add(north)
        db.flush()

    south = db.query(Plant).filter(Plant.plant_code == "SOUTH").first()
    if not south:
        south = Plant(
            plant_code="SOUTH",
            name="South Plant",
            description="Southern assembly, turbine, and packaging operations plant",
            timezone="UTC",
            location="Sector B · Southern Logistics Hub",
        )
        db.add(south)
        db.flush()

    if not ws.default_plant_id:
        ws.default_plant_id = north.id

    # Users (Admin, North Manager, North Viewer, South Manager, Global Analyst)
    demo_users = [
        {
            "email": "admin@plantpulse.io",
            "name": "Elena Vance",
            "role": "admin",
            "password": "PlantPulse!Admin2026",
            "plants": [],
        },
        {
            "email": "north.manager@plantpulse.io",
            "name": "Marcus Chen",
            "role": "manager",
            "password": "PlantPulse!NorthMgr2026",
            "plants": [(north, "manager")],
        },
        {
            "email": "north.viewer@plantpulse.io",
            "name": "Priya Nair",
            "role": "viewer",
            "password": "PlantPulse!NorthView2026",
            "plants": [(north, "viewer")],
        },
        {
            "email": "south.manager@plantpulse.io",
            "name": "David Morales",
            "role": "manager",
            "password": "PlantPulse!SouthMgr2026",
            "plants": [(south, "manager")],
        },
        {
            "email": "analyst@plantpulse.io",
            "name": "Sofia Lindqvist",
            "role": "analyst",
            "password": "PlantPulse!Analyst2026",
            "plants": [(north, "analyst"), (south, "analyst")],
        },
    ]

    admin_user = None
    for spec in demo_users:
        user = db.query(User).filter(User.email == spec["email"]).first()
        if not user:
            user = User(
                name=spec["name"],
                email=spec["email"],
                password_hash=hash_password(spec["password"]),
                role=spec["role"],
                is_active=True,
            )
            db.add(user)
            db.flush()
        if spec["role"] == "admin":
            admin_user = user

        for plant_obj, plant_role in spec["plants"]:
            exists = (
                db.query(UserPlantAccess)
                .filter(UserPlantAccess.user_id == user.id, UserPlantAccess.plant_id == plant_obj.id)
                .first()
            )
            if not exists:
                db.add(
                    UserPlantAccess(
                        user_id=user.id,
                        plant_id=plant_obj.id,
                        plant_role=plant_role,
                    )
                )
    db.flush()

    if load_sample_events:
        repo_sample = Path(__file__).resolve().parents[3] / "sample-data"
        container_sample = Path("/sample-data")
        sample_dir = repo_sample if repo_sample.exists() else container_sample
        north_csv = sample_dir / "north-plant-events.csv"
        south_csv = sample_dir / "south-plant-events.csv"

        from app.models.entities import ImportBatch
        if north_csv.exists() and db.query(ImportBatch).filter(ImportBatch.plant_id == north.id).count() == 0:
            fmt, _, rows = parse_file_content(north_csv.name, north_csv.read_bytes())
            ingest_rows_for_plant(db, north, north_csv.name, fmt, rows, admin_user, strict_atomic=True)
            logger.info("Seeded north-plant-events.csv")

        if south_csv.exists() and db.query(ImportBatch).filter(ImportBatch.plant_id == south.id).count() == 0:
            fmt, _, rows = parse_file_content(south_csv.name, south_csv.read_bytes())
            ingest_rows_for_plant(db, south, south_csv.name, fmt, rows, admin_user, strict_atomic=True)
            logger.info("Seeded south-plant-events.csv")

    db.commit()
    return {"status": "seeded", "north_id": str(north.id), "south_id": str(south.id)}
