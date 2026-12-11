from sqlalchemy import create_engine, text
from sqlalchemy.orm import DeclarativeBase, sessionmaker
from config import settings


class Base(DeclarativeBase):
    pass


engine = create_engine(
    settings.DATABASE_URL,
    pool_pre_ping=True,
    pool_size=10,
    max_overflow=20,
    connect_args={"connect_timeout": 5},
)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def init_db() -> None:
    import database.models  # noqa: F401
    Base.metadata.create_all(bind=engine)

    # Migración ligera automática para bases de datos ya creadas previamente
    migration_statements = [
        "ALTER TABLE devices ADD COLUMN IF NOT EXISTS auth_status VARCHAR(20) NOT NULL DEFAULT 'approved'",
        "ALTER TABLE devices ALTER COLUMN auth_status SET DEFAULT 'pending'",
        "ALTER TABLE devices ADD COLUMN IF NOT EXISTS device_token VARCHAR(80)",
        "ALTER TABLE devices ADD COLUMN IF NOT EXISTS pairing_code VARCHAR(12)",
        "ALTER TABLE devices ADD COLUMN IF NOT EXISTS user_agent VARCHAR(255)",
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_devices_device_token ON devices(device_token) WHERE device_token IS NOT NULL",
    ]
    with engine.begin() as conn:
        for stmt in migration_statements:
            conn.execute(text(stmt))
