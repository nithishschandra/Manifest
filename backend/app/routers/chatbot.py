import json
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import ChatbotSettings, Product
from ..schemas import ChatReplyOut, ChatRequestIn, ChatbotStatusOut

router = APIRouter(prefix="/chatbot", tags=["chatbot"])

DEFAULT_MODELS = {
    "openai": "gpt-4o-mini",
    "gemini": "gemini-2.5-flash",
    "anthropic": "claude-3-5-haiku-latest",
    "groq": "llama-3.3-70b-versatile",
    "openrouter": "openai/gpt-4o-mini",
    "custom": "gpt-4o-mini",
}

DEFAULT_BASE_URLS = {
    "openai": "https://api.openai.com/v1",
    "groq": "https://api.groq.com/openai/v1",
    "openrouter": "https://openrouter.ai/api/v1",
    "custom": "https://api.openai.com/v1",
}

DEFAULT_SYSTEM_PROMPT = (
    "You are Shoply's helpful shopping assistant. Answer questions concisely about "
    "products, pricing, stock availability, orders, and Chennai delivery."
)


def get_or_create_chatbot_settings(db: Session) -> ChatbotSettings:
    cfg = db.query(ChatbotSettings).order_by(ChatbotSettings.id).first()
    if cfg is None:
        cfg = ChatbotSettings()
        db.add(cfg)
        db.commit()
        db.refresh(cfg)
    return cfg


def mask_api_key(key: str) -> str:
    key = (key or "").strip()
    if not key:
        return ""
    if len(key) <= 10:
        return "*" * len(key)
    return f"{key[:6]}{'*' * min(12, len(key) - 10)}{key[-4:]}"


def detect_provider(api_key: str) -> str:
    key = (api_key or "").strip()
    if key.startswith("AIza"):
        return "gemini"
    if key.startswith("sk-ant-"):
        return "anthropic"
    if key.startswith("gsk_"):
        return "groq"
    if key.startswith("sk-or-"):
        return "openrouter"
    return "openai"


def resolve_provider_target(cfg: ChatbotSettings) -> tuple[str, str, str]:
    provider = cfg.provider if cfg.provider and cfg.provider != "auto" else detect_provider(cfg.api_key)
    model = (cfg.model or "").strip() or DEFAULT_MODELS.get(provider, "gpt-4o-mini")
    base_url = (cfg.api_base_url or "").strip().rstrip("/") or DEFAULT_BASE_URLS.get(provider, "")
    return provider, model, base_url


def build_system_prompt(db: Session, custom_prompt: str) -> str:
    base = (custom_prompt or "").strip() or DEFAULT_SYSTEM_PROMPT
    products = db.query(Product).order_by(Product.id.desc()).limit(30).all()
    if not products:
        return base
    lines = [
        f"- {p.name} ({p.category}): ₹{float(p.price):.2f}, stock: {p.stock}"
        for p in products
    ]
    return (
        f"{base}\n\n"
        "Store facts: Shoply delivers across Chennai. Customers can manage orders in 'My orders'.\n"
        "Current product catalog:\n" + "\n".join(lines)
    )


def _post_json(url: str, headers: dict[str, str], payload: dict) -> dict:
    body = json.dumps(payload).encode("utf-8")
    req = Request(url, data=body, headers={"Content-Type": "application/json", **headers}, method="POST")
    try:
        with urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except HTTPError as exc:
        detail = f"HTTP {exc.code}"
        try:
            err_body = json.loads(exc.read().decode("utf-8"))
            if isinstance(err_body, dict):
                err = err_body.get("error")
                if isinstance(err, dict) and err.get("message"):
                    detail = str(err["message"])
                elif isinstance(err_body.get("message"), str):
                    detail = err_body["message"]
                elif isinstance(err_body.get("detail"), str):
                    detail = err_body["detail"]
        except Exception:
            pass
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY,
            f"Chat provider error ({exc.code}): {detail}",
        ) from exc
    except (URLError, TimeoutError, json.JSONDecodeError) as exc:
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY,
            "Could not reach the chat AI service. Please try again.",
        ) from exc


def call_chat_provider(
    cfg: ChatbotSettings,
    system_prompt: str,
    messages: list[dict[str, str]],
) -> tuple[str, str, str]:
    api_key = (cfg.api_key or "").strip()
    if not api_key:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "Chatbot is not configured yet. Ask an admin to add a chat API key.",
        )

    provider, model, base_url = resolve_provider_target(cfg)

    if provider == "gemini":
        host = base_url or "https://generativelanguage.googleapis.com"
        url = f"{host}/v1beta/models/{quote(model, safe='')}:generateContent"
        data = _post_json(
            url,
            {"x-goog-api-key": api_key},
            {
                "system_instruction": {"parts": [{"text": system_prompt}]},
                "contents": [
                    {
                        "role": "model" if m["role"] == "assistant" else "user",
                        "parts": [{"text": m["content"]}],
                    }
                    for m in messages
                ],
            },
        )
        candidates = data.get("candidates") or []
        parts = ((candidates[0].get("content") or {}).get("parts") or []) if candidates else []
        reply = "".join(str(p.get("text", "")) for p in parts).strip()
        if not reply:
            raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Chat provider returned an empty response")
        return provider, model, reply

    if provider == "anthropic":
        host = base_url or "https://api.anthropic.com"
        url = f"{host}/v1/messages"
        data = _post_json(
            url,
            {"x-api-key": api_key, "anthropic-version": "2023-06-01"},
            {
                "model": model,
                "max_tokens": 800,
                "system": system_prompt,
                "messages": [{"role": m["role"], "content": m["content"]} for m in messages],
            },
        )
        blocks = data.get("content") or []
        reply = "".join(str(b.get("text", "")) for b in blocks if b.get("type") == "text").strip()
        if not reply:
            raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Chat provider returned an empty response")
        return provider, model, reply

    # OpenAI and OpenAI-compatible APIs (Groq, OpenRouter, custom)
    endpoint = base_url if base_url.endswith("/chat/completions") else f"{base_url}/chat/completions"
    data = _post_json(
        endpoint,
        {"Authorization": f"Bearer {api_key}"},
        {
            "model": model,
            "messages": [{"role": "system", "content": system_prompt}]
            + [{"role": m["role"], "content": m["content"]} for m in messages],
        },
    )
    choices = data.get("choices") or []
    message = choices[0].get("message") if choices else {}
    reply = str((message or {}).get("content") or "").strip()
    if not reply:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Chat provider returned an empty response")
    return provider, model, reply


@router.get("/status", response_model=ChatbotStatusOut)
def chatbot_status(db: Session = Depends(get_db)):
    cfg = get_or_create_chatbot_settings(db)
    return {
        "enabled": bool(cfg.is_enabled),
        "configured": bool((cfg.api_key or "").strip()),
    }


@router.post("/message", response_model=ChatReplyOut)
def send_chat_message(payload: ChatRequestIn, db: Session = Depends(get_db)):
    cfg = get_or_create_chatbot_settings(db)
    if not cfg.is_enabled:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Chatbot is currently disabled by the store admin.")
    system_prompt = build_system_prompt(db, cfg.system_prompt)
    _, _, reply = call_chat_provider(
        cfg,
        system_prompt,
        [{"role": m.role, "content": m.content} for m in payload.messages],
    )
    return {"reply": reply}
