# ml-service/db.py
import os
from datetime import datetime
from pathlib import Path
from dotenv import load_dotenv
from sqlalchemy import (
    create_engine,
    Column,
    String,
    Integer,
    SmallInteger,
    Numeric,
    Enum,
    ForeignKey,
    JSON,
    text,
)
from sqlalchemy.dialects.mysql import BIGINT, CHAR, DATETIME
from sqlalchemy.orm import declarative_base, sessionmaker

load_dotenv(Path(__file__).with_name(".env"))

# WampServer MySQL connection string (change 3306 to 3307 if MySQL 8 runs on port 3307)
DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "mysql+pymysql://root:@127.0.0.1:3306/statement_analyzer?charset=utf8mb4",
)

engine = create_engine(DATABASE_URL, pool_pre_ping=True, pool_recycle=3600)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


class User(Base):
    __tablename__ = "users"

    id = Column(BIGINT(unsigned=True), primary_key=True, autoincrement=True)
    ad_username = Column(String(64), unique=True, nullable=False)
    email = Column(String(254), unique=True, nullable=False, index=True)
    display_name = Column(String(160), nullable=False)
    mobile = Column(String(32), nullable=True)
    role = Column(Enum("user", "admin", name="user_role"), nullable=False, default="user")
    status = Column(Enum("active", "suspended", name="user_status"), nullable=False, default="active")
    credit_score = Column(Integer, nullable=False, default=650)
    created_at = Column(DATETIME(fsp=3), nullable=False, default=datetime.utcnow)
    updated_at = Column(DATETIME(fsp=3), nullable=False, default=datetime.utcnow, onupdate=datetime.utcnow)
    last_login_at = Column(DATETIME(fsp=3), nullable=True)


class LoginRecord(Base):
    __tablename__ = "login"

    id = Column(BIGINT(unsigned=True), primary_key=True, autoincrement=True)
    user_id = Column(BIGINT(unsigned=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    username = Column(String(64), nullable=False)
    success = Column(SmallInteger, nullable=False)
    failure_reason = Column(String(64), nullable=True)
    session_token_hash = Column(CHAR(64), unique=True, nullable=True)
    ip_address = Column(String(45), nullable=True)
    user_agent = Column(String(512), nullable=True)
    created_at = Column(DATETIME(fsp=3), nullable=False, default=datetime.utcnow)
    expires_at = Column(DATETIME(fsp=3), nullable=True)
    logged_out_at = Column(DATETIME(fsp=3), nullable=True)


class AuditLog(Base):
    __tablename__ = "audit"

    id = Column(BIGINT(unsigned=True), primary_key=True, autoincrement=True)
    user_id = Column(BIGINT(unsigned=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    action = Column(String(80), nullable=False)
    entity_type = Column(String(80), nullable=False)
    entity_id = Column(String(80), nullable=True)
    details = Column(JSON, nullable=True)
    ip_address = Column(String(45), nullable=True)
    created_at = Column(DATETIME(fsp=3), nullable=False, default=datetime.utcnow)


class AnalyzedStatementReport(Base):
    __tablename__ = "analyzed_statement_reports"

    id = Column(BIGINT(unsigned=True), primary_key=True, autoincrement=True)
    user_id = Column(BIGINT(unsigned=True), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    file_name = Column(String(255), nullable=False)
    file_size = Column(BIGINT(unsigned=True), nullable=True)
    file_sha256 = Column(CHAR(64), nullable=True)
    status = Column(Enum("success", "failed", name="report_status"), nullable=False)
    transaction_count = Column(Integer, nullable=False, default=0)
    opening_balance = Column(Numeric(20, 2), nullable=True)
    closing_balance = Column(Numeric(20, 2), nullable=True)
    total_inflow = Column(Numeric(20, 2), nullable=True)
    total_outflow = Column(Numeric(20, 2), nullable=True)
    net_cash_flow = Column(Numeric(20, 2), nullable=True)
    integrity_status = Column(String(40), nullable=True)
    integrity_score = Column(Numeric(5, 2), nullable=True)
    analysis_summary = Column(JSON, nullable=True)
    failure_message = Column(String(500), nullable=True)
    analyzed_at = Column(DATETIME(fsp=3), nullable=False, default=datetime.utcnow)


def init_db():
    # Auto-create the database on whichever MySQL/MariaDB port is configured
    base_url, db_name_with_query = DATABASE_URL.rsplit("/", 1)
    db_name = db_name_with_query.split("?")[0]
    root_engine = create_engine(f"{base_url}/?charset=utf8mb4")
    with root_engine.begin() as conn:
        conn.execute(
            text(
                f"CREATE DATABASE IF NOT EXISTS `{db_name}` "
                "CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
            )
        )
    root_engine.dispose()

    Base.metadata.create_all(bind=engine)
    with engine.begin() as conn:
        col_check = conn.execute(
            text(
                "SELECT COUNT(*) FROM information_schema.COLUMNS "
                "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'credit_score'"
            )
        ).scalar()
        if col_check == 0:
            conn.execute(text("ALTER TABLE users ADD COLUMN credit_score INT NOT NULL DEFAULT 650 AFTER status"))


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()