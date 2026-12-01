from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Order, OrderItem, Product, User
from ..schemas import (
    ChatbotConfigIn,
    ChatbotConfigOut,
    ChatbotTestOut,
    MessageOut,
    OrderAdminOut,
    OrderOut,
    OrderStatusIn,
    ProductIn,
    ProductOut,
    StatsOut,
    UserOut,
)
from ..security import admin_user
from .chatbot import (
    call_chat_provider,
    detect_provider,
    get_or_create_chatbot_settings,
    mask_api_key,
)
from .orders import restore_stock

router = APIRouter(prefix="/admin", tags=["admin"])


@router.get("/stats", response_model=StatsOut)
def stats(_: User = Depends(admin_user), db: Session = Depends(get_db)):
    revenue = (
        db.query(func.coalesce(func.sum(Order.total), 0))
        .filter(Order.status != "Cancelled")
        .scalar()
    )
    return {
        "users": db.query(User).count(),
        "products": db.query(Product).count(),
        "orders": db.query(Order).count(),
        "pending_orders": db.query(Order).filter(Order.status == "Processing").count(),
        "revenue": float(revenue or 0),
    }


# ---------- products ----------

def _get_product(db: Session, product_id: int) -> Product:
    product = db.get(Product, product_id)
    if not product:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Product not found")
    return product


@router.post("/products", response_model=ProductOut, status_code=status.HTTP_201_CREATED)
def create_product(data: ProductIn, _: User = Depends(admin_user), db: Session = Depends(get_db)):
    product = Product(**data.model_dump())
    db.add(product)
    db.commit()
    db.refresh(product)
    return product


@router.put("/products/{product_id}", response_model=ProductOut)
def update_product(product_id: int, data: ProductIn, _: User = Depends(admin_user), db: Session = Depends(get_db)):
    product = _get_product(db, product_id)
    for key, value in data.model_dump().items():
        setattr(product, key, value)
    db.commit()
    db.refresh(product)
    return product


@router.delete("/products/{product_id}", response_model=MessageOut)
def delete_product(product_id: int, _: User = Depends(admin_user), db: Session = Depends(get_db)):
    product = _get_product(db, product_id)
    if db.query(OrderItem).filter(OrderItem.product_id == product_id).first():
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "This product appears in past orders. Set its stock to 0 instead of deleting it.",
        )
    db.delete(product)
    db.commit()
    return {"message": "Product deleted"}


# ---------- orders ----------

def _admin_order(order: Order) -> dict:
    data = OrderOut.model_validate(order).model_dump()
    data["customer_name"] = order.user.name
    data["customer_email"] = order.user.email
    return data


@router.get("/orders", response_model=list[OrderAdminOut])
def list_orders(
    status_filter: Optional[str] = None,
    _: User = Depends(admin_user),
    db: Session = Depends(get_db),
):
    query = db.query(Order)
    if status_filter:
        query = query.filter(Order.status == status_filter)
    return [_admin_order(o) for o in query.order_by(Order.id.desc()).all()]


@router.patch("/orders/{order_id}/status", response_model=OrderAdminOut)
def update_order_status(
    order_id: int,
    data: OrderStatusIn,
    _: User = Depends(admin_user),
    db: Session = Depends(get_db),
):
    order = db.get(Order, order_id)
    if not order:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Order not found")
    if order.status == "Cancelled" and data.status != "Cancelled":
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Cancelled orders cannot be reopened")
    if data.status == "Cancelled" and order.status != "Cancelled":
        if order.status != "Processing":
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Only orders that are still processing can be cancelled")
        restore_stock(db, order)
    order.status = data.status
    db.commit()
    db.refresh(order)
    return _admin_order(order)


# ---------- users ----------

@router.get("/users", response_model=list[UserOut])
def list_users(_: User = Depends(admin_user), db: Session = Depends(get_db)):
    return [UserOut.model_validate(u) for u in db.query(User).order_by(User.id).all()]


# ---------- chatbot ----------

def _chatbot_out(cfg) -> dict:
    key = (cfg.api_key or "").strip()
    detected = cfg.provider if cfg.provider and cfg.provider != "auto" else (detect_provider(key) if key else "auto")
    return {
        "provider": cfg.provider or "auto",
        "has_api_key": bool(key),
        "masked_api_key": mask_api_key(key),
        "detected_provider": detected,
        "api_base_url": cfg.api_base_url or "",
        "model": cfg.model or "",
        "system_prompt": cfg.system_prompt or "",
        "is_enabled": bool(cfg.is_enabled),
        "updated_at": cfg.updated_at,
    }


@router.get("/chatbot", response_model=ChatbotConfigOut)
def get_chatbot_config(_: User = Depends(admin_user), db: Session = Depends(get_db)):
    return _chatbot_out(get_or_create_chatbot_settings(db))


@router.put("/chatbot", response_model=ChatbotConfigOut)
def update_chatbot_config(
    data: ChatbotConfigIn,
    _: User = Depends(admin_user),
    db: Session = Depends(get_db),
):
    cfg = get_or_create_chatbot_settings(db)
    cfg.provider = data.provider
    cfg.api_base_url = data.api_base_url
    cfg.model = data.model
    cfg.system_prompt = data.system_prompt
    cfg.is_enabled = data.is_enabled
    if data.clear_api_key:
        cfg.api_key = ""
    elif data.api_key is not None and data.api_key.strip():
        cfg.api_key = data.api_key.strip()
    db.commit()
    db.refresh(cfg)
    return _chatbot_out(cfg)


@router.post("/chatbot/test", response_model=ChatbotTestOut)
def test_chatbot_config(_: User = Depends(admin_user), db: Session = Depends(get_db)):
    cfg = get_or_create_chatbot_settings(db)
    provider, model, reply = call_chat_provider(
        cfg,
        "You are a connection test assistant. Reply briefly in one short sentence.",
        [{"role": "user", "content": "Say hello and confirm the Shoply chatbot connection works."}],
    )
    return {"ok": True, "provider": provider, "model": model, "reply": reply}
