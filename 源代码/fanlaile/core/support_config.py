"""客服模型设置。支持多家 OpenAI 兼容接口，仅管理员可写，密钥永不序列化到接口响应。"""
import os
import re
from urllib.parse import urlsplit

from cryptography.fernet import Fernet, InvalidToken
from django.conf import settings
from django.core.cache import cache
from django.db import transaction

from .auth import ApiError, api, body, ok, to_int
from .models import SupportConfig

DEFAULT_PROVIDER = "deepseek"
PROVIDERS = (
    {
        "key": "deepseek",
        "label": "DeepSeek",
        "endpoint": "https://api.deepseek.com/chat/completions",
        "models": ("deepseek-flash", "deepseek-v4-pro", "deepseek-chat", "deepseek-reasoner"),
        "defaultModel": "deepseek-flash",
        "envKey": "DEEPSEEK_API_KEY",
        "jsonMode": True,
    },
    {
        "key": "openai",
        "label": "OpenAI",
        "endpoint": "https://api.openai.com/v1/chat/completions",
        "models": ("gpt-4o-mini", "gpt-4o", "gpt-4.1-mini", "gpt-4.1"),
        "defaultModel": "gpt-4o-mini",
        "envKey": "OPENAI_API_KEY",
        "jsonMode": True,
    },
    {
        "key": "qwen",
        "label": "通义千问（阿里云百炼）",
        "endpoint": "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions",
        "models": ("qwen-turbo", "qwen-plus", "qwen-max", "qwen-long"),
        "defaultModel": "qwen-plus",
        "envKey": "DASHSCOPE_API_KEY",
        "jsonMode": True,
    },
    {
        "key": "zhipu",
        "label": "智谱 GLM（BigModel）",
        "endpoint": "https://open.bigmodel.cn/api/paas/v4/chat/completions",
        "models": ("glm-4-flash", "glm-4-air", "glm-4-plus"),
        "defaultModel": "glm-4-flash",
        "envKey": "ZHIPU_API_KEY",
        "jsonMode": True,
    },
    {
        "key": "moonshot",
        "label": "Kimi（Moonshot）",
        "endpoint": "https://api.moonshot.cn/v1/chat/completions",
        "models": ("moonshot-v1-8k", "moonshot-v1-32k", "moonshot-v1-128k"),
        "defaultModel": "moonshot-v1-8k",
        "envKey": "MOONSHOT_API_KEY",
        "jsonMode": True,
    },
    {
        "key": "siliconflow",
        "label": "硅基流动 SiliconFlow",
        "endpoint": "https://api.siliconflow.cn/v1/chat/completions",
        "models": (
            "deepseek-ai/DeepSeek-V3",
            "Qwen/Qwen2.5-72B-Instruct",
            "Qwen/Qwen2.5-32B-Instruct",
        ),
        "defaultModel": "deepseek-ai/DeepSeek-V3",
        "envKey": "SILICONFLOW_API_KEY",
        "jsonMode": True,
    },
    {
        "key": "custom",
        "label": "自定义（OpenAI 兼容接口）",
        "endpoint": "",
        "models": (),
        "defaultModel": "",
        "envKey": "AI_SUPPORT_API_KEY",
        "jsonMode": True,
        "custom": True,
    },
)
PROVIDER_MAP = {item["key"]: item for item in PROVIDERS}
# 兼容旧引用
ENDPOINT = PROVIDER_MAP[DEFAULT_PROVIDER]["endpoint"]
MODELS = PROVIDER_MAP[DEFAULT_PROVIDER]["models"]

IDENTITY = "我是饭小助，饭来了平台的智能客服。可以帮你查订单、了解平台规则，也可以为你转人工。"
MODEL_RE = re.compile(r"[A-Za-z0-9._:/\-]{1,80}")
URL_RE = re.compile(r"https?://\S+", re.I)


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


def provider_info(provider):
    return PROVIDER_MAP.get(provider or DEFAULT_PROVIDER, PROVIDER_MAP[DEFAULT_PROVIDER])


def default_endpoint(provider):
    return provider_info(provider)["endpoint"]


def effective_endpoint(cfg):
    """配置中的接口地址；为空时回退到对应服务商的默认地址。"""
    info = provider_info(getattr(cfg, "provider", DEFAULT_PROVIDER))
    return (getattr(cfg, "endpoint", "") or "").strip() or info["endpoint"]


def env_api_key(provider):
    info = provider_info(provider)
    return os.getenv(info.get("envKey", "AI_SUPPORT_API_KEY"), "").strip()


def load_config():
    saved = SupportConfig.objects.filter(pk=1).first()
    if saved is not None:
        return saved
    provider = os.getenv("AI_SUPPORT_PROVIDER", DEFAULT_PROVIDER).strip().lower()
    if provider not in PROVIDER_MAP:
        provider = DEFAULT_PROVIDER
    info = provider_info(provider)
    endpoint = os.getenv("AI_SUPPORT_ENDPOINT", "").strip() or info["endpoint"]
    model = os.getenv("AI_SUPPORT_MODEL", "").strip()
    if not model and provider == DEFAULT_PROVIDER:
        model = os.getenv("DEEPSEEK_MODEL", "").strip()
    if not model:
        model = info["defaultModel"]
    return SupportConfig(
        pk=1,
        enabled=bool(env_api_key(provider)),
        provider=provider,
        endpoint=endpoint,
        model=model,
    )


def blocked():
    return os.getenv("AI_SERVICE_ENABLED", "1").lower() in ("false", "0")


def credential(cfg):
    if not cfg.encrypted_key:
        return env_api_key(cfg.provider)
    try:
        return cipher().decrypt(cfg.encrypted_key.encode()).decode()
    except (InvalidToken, OSError, ValueError):
        return ""


def public(cfg):
    info = provider_info(cfg.provider)
    key = credential(cfg)
    source = "admin" if cfg.encrypted_key else "env" if key else "none"
    endpoint = effective_endpoint(cfg)
    providers = [
        {
            "key": item["key"],
            "label": item["label"],
            "endpoint": item["endpoint"],
            "models": list(item["models"]),
            "custom": bool(item.get("custom")),
        }
        for item in PROVIDERS
    ]
    return dict(
        provider=info["key"],
        providerLabel=info["label"],
        providers=providers,
        endpoint=endpoint,
        defaultEndpoint=info["endpoint"],
        model=cfg.model,
        models=list(info["models"]),
        timeout=cfg.timeout,
        enabled=cfg.enabled,
        blocked=blocked(),
        identity=IDENTITY,
        keySource=source,
        hasKey=bool(key),
        updatedAt=cfg.updated_at.strftime("%Y-%m-%d %H:%M") if cfg.updated_at else "",
    )


def _clean_endpoint(value, info):
    if not isinstance(value, str):
        raise ApiError("接口地址格式不正确")
    endpoint = value.strip()
    if not endpoint:
        if info.get("custom"):
            raise ApiError("请填写自定义接口地址")
        endpoint = info["endpoint"]
    if len(endpoint) > 255:
        raise ApiError("接口地址过长")
    if not URL_RE.match(endpoint):
        raise ApiError("接口地址需为 http(s) 开头的完整地址")
    parsed = urlsplit(endpoint)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ApiError("接口地址需为 http(s) 开头的完整地址")
    return endpoint


def apply(cfg, data):
    old_provider = cfg.provider or DEFAULT_PROVIDER
    old_endpoint = effective_endpoint(cfg)
    provider = str(data.get("provider", old_provider) or DEFAULT_PROVIDER).strip().lower()
    info = PROVIDER_MAP.get(provider)
    if info is None:
        raise ApiError("请选择支持的模型服务商")
    endpoint_input = data["endpoint"] if "endpoint" in data else None
    if endpoint_input is None:
        endpoint = cfg.endpoint or info["endpoint"] if provider == old_provider else info["endpoint"]
        endpoint = _clean_endpoint(endpoint, info)
    else:
        endpoint = _clean_endpoint(endpoint_input, info)

    raw_model = data.get("model", cfg.model)
    if not isinstance(raw_model, str):
        raise ApiError("请选择支持的客服模型")
    model = raw_model.strip()
    if info["models"]:
        if model not in info["models"]:
            raise ApiError("请选择支持的客服模型")
    elif not MODEL_RE.fullmatch(model):
        raise ApiError("请填写正确的模型名称")

    timeout = to_int(data.get("timeout", cfg.timeout), "timeout", minimum=3, maximum=30)
    enabled = data.get("enabled", cfg.enabled)
    remove = data.get("clearKey", False)
    if not isinstance(enabled, bool) or not isinstance(remove, bool):
        raise ApiError("开关参数错误")
    raw = data.get("apiKey", "")
    if not isinstance(raw, str) or (raw and not re.fullmatch(r"[!-~]{12,256}", raw)):
        raise ApiError("密钥格式无效，请检查空格和长度")
    if remove and raw:
        raise ApiError("不能同时替换和删除密钥")
    if (
        cfg.encrypted_key
        and not raw
        and not remove
        and (provider != old_provider or endpoint != old_endpoint)
    ):
        raise ApiError("切换服务商或接口地址后，请重新填写 API Key")

    cfg.provider = provider
    cfg.endpoint = endpoint
    cfg.model = model
    cfg.timeout = timeout
    cfg.enabled = enabled
    if remove:
        cfg.encrypted_key = ""
        cfg.enabled = False
    return raw or credential(cfg)


@api(methods=("GET", "POST"), auth=True, roles=("admin",))
def configure(request):
    if request.method == "GET":
        return ok(config=public(load_config()))
    data = body(request)
    with transaction.atomic():
        cfg = load_config()
        key = apply(cfg, data)
        if cfg.enabled and not key:
            raise ApiError("启用前请先配置 API Key")
        if data.get("apiKey"):
            try:
                cfg.encrypted_key = cipher(create=True).encrypt(key.encode()).decode()
            except (OSError, ValueError):
                raise ApiError("密钥存储不可用，请检查服务端加密配置", 503)
        cfg.save()
    return ok(config=public(cfg))


@api(methods=("POST",), auth=True, roles=("admin",))
def probe(request):
    from .support_ai import predict
    cfg = load_config()
    key = apply(cfg, body(request))
    if not key or blocked():
        raise ApiError("请先配置密钥并确认服务端允许远程调用")
    if not cache.add(f"support-probe-{request.user_obj.pk}", True, timeout=5):
        raise ApiError("请稍等 5 秒再测试", 429)
    intent = predict(cfg, key, "customer", "配送费怎么算", ["fee"])
    if intent != "fee":
        raise ApiError("未通过测试，请检查服务商、接口地址、密钥、模型、额度与网络连接", 502)
    return ok(message="连接成功，配送费问题识别正确。")
