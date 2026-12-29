"""客服模型设置。仅管理员可写，密钥永不序列化到接口响应。"""
import os
import re

from cryptography.fernet import Fernet, InvalidToken
from django.conf import settings
from django.core.cache import cache
from django.db import transaction

from .auth import ApiError, api, body, ok, to_int
from .models import SupportConfig

ENDPOINT = "https://api.deepseek.com/chat/completions"
MODELS = ("deepseek-flash", "deepseek-v4-pro")
IDENTITY = "我是饭小助，饭来了平台的智能客服。可以帮你查订单、了解平台规则，也可以为你转人工。"


def cipher(create=False):
    key = os.environ.get("FANLAILE_AI_MASTER_KEY")
    if not key:
        path = settings.BASE_DIR / "data" / "support.key"
        if create and not path.exists():
            try:
                with os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb") as f:
                    f.write(Fernet.generate_key())
            except FileExistsError:
                pass
        key = path.read_bytes()
    return Fernet(key)


def load_config():
    return SupportConfig.objects.filter(pk=1).first() or SupportConfig(
        pk=1, enabled=bool(os.getenv("DEEPSEEK_API_KEY", "").strip()),
        model=os.getenv("DEEPSEEK_MODEL") or MODELS[0])


def blocked():
    return os.getenv("AI_SERVICE_ENABLED", "1").lower() in ("false", "0")


def credential(cfg):
    if not cfg.encrypted_key:
        return os.getenv("DEEPSEEK_API_KEY", "").strip()
    try:
        return cipher().decrypt(cfg.encrypted_key.encode()).decode()
    except (InvalidToken, OSError, ValueError):
        return ""


def public(cfg):
    source = "admin" if cfg.encrypted_key else "env" if credential(cfg) else "none"
    return dict(model=cfg.model, models=MODELS, timeout=cfg.timeout, enabled=cfg.enabled,
                blocked=blocked(), endpoint=ENDPOINT, identity=IDENTITY,
                keySource=source, hasKey=bool(credential(cfg)),
                updatedAt=cfg.updated_at.strftime("%Y-%m-%d %H:%M") if cfg.updated_at else "")


def apply(cfg, data):
    cfg.model = data.get("model", cfg.model)
    if cfg.model not in MODELS:
        raise ApiError("请选择支持的客服模型")
    cfg.timeout = to_int(data.get("timeout",cfg.timeout), "timeout", minimum=3, maximum=30)
    cfg.enabled = data.get("enabled", cfg.enabled)
    remove = data.get("clearKey", False)
    if not isinstance(cfg.enabled,bool) or not isinstance(remove,bool):
        raise ApiError("开关参数错误")
    raw = data.get("apiKey","")
    if not isinstance(raw,str) or (raw and not re.fullmatch(r"[!-~]{12,256}",raw)):
        raise ApiError("密钥格式无效，请检查空格和长度")
    if remove and raw:
        raise ApiError("不能同时替换和删除密钥")
    if remove:
        cfg.encrypted_key = ""
        cfg.enabled = False
    return raw or credential(cfg)


@api(methods=("GET","POST"), auth=True, roles=("admin",))
def configure(request):
    if request.method == "GET":
        return ok(config=public(load_config()))
    data = body(request)
    with transaction.atomic():
        cfg = load_config()
        key = apply(cfg,data)
        if cfg.enabled and not key:
            raise ApiError("启用前请先配置 API Key")
        if data.get("apiKey"):
            try:
                cfg.encrypted_key = cipher(create=True).encrypt(key.encode()).decode()
            except (OSError,ValueError):
                raise ApiError("密钥存储不可用，请检查服务端加密配置", 503)
        cfg.save()
    return ok(config=public(cfg))


@api(methods=("POST",), auth=True, roles=("admin",))
def probe(request):
    from .support_ai import predict
    cfg = load_config()
    key = apply(cfg,body(request))
    if not key or blocked():
        raise ApiError("请先配置密钥并确认服务端允许远程调用")
    if not cache.add(f"support-probe-{request.user_obj.pk}", True, timeout=5):
        raise ApiError("请稍等 5 秒再测试",429)
    intent = predict(cfg,key,"customer","配送费怎么算",["fee"])
    if intent != "fee":
        raise ApiError("未通过测试，请检查密钥、账户额度、模型和网络连接",502)
    return ok(message="连接成功，配送费问题识别正确。")

