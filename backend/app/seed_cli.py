from app.core.database import SessionLocal
from app.core.logging import setup_logging
from app.services.seed import seed_initial_data


def main():
    setup_logging()
    db = SessionLocal()
    try:
        res = seed_initial_data(db, load_sample_events=True)
        print(f"Seed complete: {res}")
    finally:
        db.close()


if __name__ == "__main__":
    main()
