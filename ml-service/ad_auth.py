# ml-service/ad_auth.py
from datetime import datetime, timedelta
import hashlib
import json
import os
from pathlib import Path
import secrets
from typing import Optional, Any, Dict

import jwt
from dotenv import load_dotenv
from fastapi import APIRouter, Depends, HTTPException, Header, Request
from pydantic import BaseModel
from sqlalchemy import or_
from sqlalchemy.orm import Session

from db import get_db, User, LoginRecord, AuditLog, AnalyzedStatementReport
# from database import get_db, User, LoginRecord, AuditLog, AnalyzedStatementReport

load_dotenv(Path(__file__).with_name(".env"))

AD_TENANT_ID = os.getenv("AD_TENANT_ID")
AD_CLIENT_ID = os.getenv("AD_CLIENT_ID")
AD_AUTHORITY = os.getenv("AD_AUTHORITY", "https://login.microsoftonline.com/")
AD_JWKS_URL = os.getenv(
    "AD_JWKS_URL",
    "https://login.microsoftonline.com/common/discovery/keys",
)

router = APIRouter(prefix="/api/v1", tags=["Auth, Audit & Admin"])


# --- EXISTING AD / ENTRA ID HELPERS ---

def get_ad_token_config() -> dict:
    return {
        "tenant_id": AD_TENANT_ID,
        "client_id": AD_CLIENT_ID,
        "authority": AD_AUTHORITY,
        "jwks_url": AD_JWKS_URL,
    }


def validate_ad_token(token: str) -> dict:
    """Placeholder for Entra ID / Active Directory validation.

    In production, fetch the tenant JWKS and validate the token signature, issuer,
    audience, and expiry before accepting a user session.
    """
    if not token:
        raise ValueError("Missing token")

    try:
        payload = jwt.decode(
            token,
            options={"verify_signature": False, "verify_exp": False},
            algorithms=["RS256"],
        )
        return payload
    except Exception as exc:
        raise ValueError(f"Token validation failed: {exc}") from exc


# --- PYDANTIC SCHEMAS ---

class AdVerifyRequest(BaseModel):
    username: str  # Accepts either ad_username or email
    token: Optional[str] = None  # Optional AD JWT if passed by frontend


class CreateUserRequest(BaseModel):
    ad_username: str
    email: str
    display_name: str
    mobile: Optional[str] = None
    role: str = "user"
    credit_score: int = 650


class UpdateUserRequest(BaseModel):
    display_name: Optional[str] = None
    mobile: Optional[str] = None
    role: Optional[str] = None
    status: Optional[str] = None
    credit_score: Optional[int] = None
    credit_score_delta: Optional[int] = None


class SaveReportRequest(BaseModel):
    user_id: int
    file_name: str
    file_size: Optional[int] = None
    file_sha256: Optional[str] = None
    status: str = "success"
    transaction_count: int = 0
    opening_balance: Optional[float] = None
    closing_balance: Optional[float] = None
    total_inflow: Optional[float] = None
    total_outflow: Optional[float] = None
    net_cash_flow: Optional[float] = None
    integrity_status: Optional[str] = None
    integrity_score: Optional[float] = None
    analysis_summary: Optional[Dict[str, Any]] = None
    failure_message: Optional[str] = None


# --- AUDIT & ADMIN GUARDS ---

def log_audit(
    db: Session,
    user_id: Optional[int],
    action: str,
    entity_type: str,
    entity_id: Optional[str],
    details: Optional[Dict[str, Any]],
    request: Request,
):
    db.add(AuditLog(
        user_id=user_id,
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        details=details,
        ip_address=request.client.host if request.client else None,
    ))


def require_admin(x_admin_identity: Optional[str] = Header(None), db: Session = Depends(get_db)) -> User:
    if not x_admin_identity:
        raise HTTPException(status_code=401, detail="Missing X-Admin-Identity header")
    ident = x_admin_identity.lower().strip()
    admin = db.query(User).filter(or_(User.email == ident, User.ad_username == ident)).first()
    if not admin or admin.role != "admin" or admin.status != "active":
        raise HTTPException(status_code=403, detail="Active Admin privileges required")
    return admin


# --- API ENDPOINTS ---

@router.get("/auth/ad-config")
def ad_config():
    return get_ad_token_config()


# 1. AD Allowlist Gatekeeper + Login Table Logging
@router.post("/auth/verify-ad-user")
def verify_ad_user(payload: AdVerifyRequest, request: Request, db: Session = Depends(get_db)):
    ident = payload.username.lower().strip()

    if payload.token:
        try:
            claims = validate_ad_token(payload.token)
            token_ident = (
                claims.get("preferred_username")
                or claims.get("upn")
                or claims.get("email")
                or ""
            ).lower().strip()
            if token_ident:
                ident = token_ident
        except ValueError as exc:
            raise HTTPException(status_code=401, detail=str(exc))

    user = db.query(User).filter(or_(User.email == ident, User.ad_username == ident)).first()

    ip = request.client.host if request.client else None
    ua = (request.headers.get("user-agent") or "")[:512]

    if not user:
        db.add(LoginRecord(
            user_id=None,
            username=ident[:64],
            success=0,
            failure_reason="NOT_PROVISIONED_BY_ADMIN",
            ip_address=ip,
            user_agent=ua,
        ))
        db.commit()
        raise HTTPException(
            status_code=403,
            detail="Access Denied: Your Active Directory account has not been created by an Administrator.",
        )

    if user.status == "suspended":
        db.add(LoginRecord(
            user_id=user.id,
            username=user.ad_username,
            success=0,
            failure_reason="ACCOUNT_SUSPENDED",
            ip_address=ip,
            user_agent=ua,
        ))
        db.commit()
        raise HTTPException(
            status_code=403,
            detail="Access Denied: Your account has been suspended by an Administrator.",
        )

    raw_token = secrets.token_hex(32)
    token_hash = hashlib.sha256(raw_token.encode()).hexdigest()
    now = datetime.utcnow()

    user.last_login_at = now
    db.add(LoginRecord(
        user_id=user.id,
        username=user.ad_username,
        success=1,
        session_token_hash=token_hash,
        ip_address=ip,
        user_agent=ua,
        expires_at=now + timedelta(hours=12),
    ))
    log_audit(db, user.id, "AD_LOGIN_SUCCESS", "users", str(user.id), {"ad_username": user.ad_username}, request)
    db.commit()

    return {
        "authorized": True,
        "sessionToken": raw_token,
        "user": {
            "id": str(user.id),
            "username": user.ad_username,
            "name": user.display_name,
            "email": user.email,
            "mobile": user.mobile,
            "role": user.role,
            "status": user.status,
            "creditScore": user.credit_score,
        },
    }


# 2. List Provisioned Users
@router.get("/admin/users")
def list_users(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    users = db.query(User).order_by(User.created_at.desc()).all()
    return [
        {
            "id": str(u.id),
            "adUsername": u.ad_username,
            "email": u.email,
            "displayName": u.display_name,
            "mobile": u.mobile,
            "role": u.role,
            "status": u.status,
            "creditScore": u.credit_score,
            "lastLoginAt": u.last_login_at.isoformat() if u.last_login_at else None,
        }
        for u in users
    ]


# 3. Create / Provision AD User
@router.post("/admin/users")
def create_user(
    payload: CreateUserRequest,
    request: Request,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    ad_user = payload.ad_username.lower().strip()
    email = payload.email.lower().strip()
    role = payload.role.lower() if payload.role.lower() in {"user", "admin"} else "user"

    if db.query(User).filter(or_(User.ad_username == ad_user, User.email == email)).first():
        raise HTTPException(status_code=400, detail="A user with this AD username or email already exists.")

    new_user = User(
        ad_username=ad_user,
        email=email,
        display_name=payload.display_name.strip(),
        mobile=payload.mobile.strip() if payload.mobile else None,
        role=role,
        status="active",
        credit_score=payload.credit_score,
    )
    db.add(new_user)
    db.flush()
    log_audit(
        db,
        admin.id,
        "ADMIN_CREATE_USER",
        "users",
        str(new_user.id),
        {"ad_username": ad_user, "role": role, "credit_score": payload.credit_score},
        request,
    )
    db.commit()
    db.refresh(new_user)

    return {
        "id": str(new_user.id),
        "adUsername": new_user.ad_username,
        "email": new_user.email,
        "displayName": new_user.display_name,
        "mobile": new_user.mobile,
        "role": new_user.role,
        "status": new_user.status,
        "creditScore": new_user.credit_score,
    }


# 4. Edit User Profile (Rename, Role, Suspend/Activate, Add/Remove Credit Score)
@router.patch("/admin/users/{user_id}")
def update_user(
    user_id: int,
    payload: UpdateUserRequest,
    request: Request,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    changes: Dict[str, Any] = {}
    if payload.display_name is not None:
        user.display_name = payload.display_name.strip()
        changes["display_name"] = user.display_name
    if payload.mobile is not None:
        user.mobile = payload.mobile.strip() or None
        changes["mobile"] = user.mobile
    if payload.role is not None and payload.role.lower() in {"user", "admin"}:
        user.role = payload.role.lower()
        changes["role"] = user.role
    if payload.status is not None and payload.status.lower() in {"active", "suspended"}:
        user.status = payload.status.lower()
        changes["status"] = user.status
    if payload.credit_score is not None:
        user.credit_score = max(0, payload.credit_score)
        changes["credit_score"] = user.credit_score
    elif payload.credit_score_delta is not None:
        user.credit_score = max(0, user.credit_score + payload.credit_score_delta)
        changes["credit_score"] = user.credit_score

    log_audit(db, admin.id, "ADMIN_UPDATE_USER", "users", str(user.id), changes, request)
    db.commit()
    db.refresh(user)

    return {
        "id": str(user.id),
        "adUsername": user.ad_username,
        "email": user.email,
        "displayName": user.display_name,
        "mobile": user.mobile,
        "role": user.role,
        "status": user.status,
        "creditScore": user.credit_score,
    }


# 5. Delete User
@router.delete("/admin/users/{user_id}")
def delete_user(
    user_id: int,
    request: Request,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if user.id == admin.id:
        raise HTTPException(status_code=400, detail="You cannot delete your own active admin account.")

    log_audit(db, admin.id, "ADMIN_DELETE_USER", "users", str(user.id), {"ad_username": user.ad_username}, request)
    db.delete(user)
    db.commit()
    return {"success": True}


# 6. Persist Analyzed Statement Reports & Fetch History
@router.post("/reports")
def save_analyzed_report(payload: SaveReportRequest, request: Request, db: Session = Depends(get_db)):
    report = AnalyzedStatementReport(
        user_id=payload.user_id,
        file_name=payload.file_name,
        file_size=payload.file_size,
        file_sha256=payload.file_sha256,
        status="success" if payload.status == "success" else "failed",
        transaction_count=payload.transaction_count,
        opening_balance=payload.opening_balance,
        closing_balance=payload.closing_balance,
        total_inflow=payload.total_inflow,
        total_outflow=payload.total_outflow,
        net_cash_flow=payload.net_cash_flow,
        integrity_status=payload.integrity_status,
        integrity_score=payload.integrity_score,
        analysis_summary=payload.analysis_summary,
        failure_message=payload.failure_message,
    )
    db.add(report)
    db.flush()
    log_audit(
        db,
        payload.user_id,
        "ANALYZE_STATEMENT",
        "analyzed_statement_reports",
        str(report.id),
        {"file_name": payload.file_name, "status": payload.status},
        request,
    )
    db.commit()
    return {"id": str(report.id), "status": "saved"}


@router.get("/reports/{user_id}")
def get_user_reports(user_id: int, db: Session = Depends(get_db)):
    reports = (
        db.query(AnalyzedStatementReport)
        .filter(AnalyzedStatementReport.user_id == user_id)
        .order_by(AnalyzedStatementReport.analyzed_at.desc())
        .limit(100)
        .all()
    )
    return [
        {
            "id": str(r.id),
            "fileName": r.file_name,
            "analyzedAt": r.analyzed_at.isoformat(),
            "transactionCount": r.transaction_count,
            "status": r.status,
            "openingBalance": float(r.opening_balance) if r.opening_balance is not None else None,
            "closingBalance": float(r.closing_balance) if r.closing_balance is not None else None,
            "totalInflow": float(r.total_inflow) if r.total_inflow is not None else None,
            "totalOutflow": float(r.total_outflow) if r.total_outflow is not None else None,
            "netCashFlow": float(r.net_cash_flow) if r.net_cash_flow is not None else None,
            "integrityStatus": r.integrity_status,
            "integrityScore": float(r.integrity_score) if r.integrity_score is not None else None,
            "failureMessage": r.failure_message,
        }
        for r in reports
    ]